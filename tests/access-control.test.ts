import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Could not determine free port')));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForServer(baseUrl: string, child: ChildProcess, timeoutMs = 15000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (child.exitCode !== null) {
      throw new Error(`Server process exited prematurely with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/fares`);
      if (res.ok) return;
    } catch {
      // Wait for port bind
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Timed out waiting for YATRA server to start');
}

async function apiJson<T = Record<string, unknown>>(
  baseUrl: string,
  reqPath: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {}
): Promise<{ status: number; data: T; text: string }> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${reqPath}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data = {} as T;
  try {
    data = JSON.parse(text) as T;
  } catch {
    // Non-JSON payload
  }
  return { status: res.status, data, text };
}

async function loginSeededUser(baseUrl: string, phone: string, role: 'user' | 'driver'): Promise<string> {
  const otpReq = await apiJson<{ demoOtp?: string }>(baseUrl, '/api/auth/request-otp', {
    method: 'POST',
    body: { identifier: phone, role },
  });
  assert.equal(otpReq.status, 200);
  assert.ok(otpReq.data.demoOtp, `Expected relay demoOtp for ${role} test sign-in`);

  const verify = await apiJson<{ token?: string }>(baseUrl, '/api/auth/verify-otp', {
    method: 'POST',
    body: { identifier: phone, role, otp: otpReq.data.demoOtp },
  });
  assert.equal(verify.status, 200);
  assert.ok(verify.data.token, `Expected session token for ${role}`);
  return verify.data.token;
}

describe('YATRA Server Access Control & Authorization Regression Suite', () => {
  let baseUrl = '';
  let serverProc: ChildProcess | null = null;

  before(async () => {
    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    serverProc = spawn(process.execPath, ['server.ts'], {
      cwd: path.resolve(process.cwd()),
      env: {
        ...process.env,
        PORT: String(port),
        NODE_ENV: 'production',
        SESSION_SECRET: 'test-suite-ephemeral-session-secret',
        GOOGLE_CLIENT_ID: '',
        WHATSAPP_CLOUD_ACCESS_TOKEN: '',
        WHATSAPP_PHONE_NUMBER_ID: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForServer(baseUrl, serverProc);
  });

  after(() => {
    if (serverProc && serverProc.exitCode === null) {
      serverProc.kill('SIGTERM');
    }
  });

  test('Denies unauthenticated access to all protected routes, SSE stream, and unknown API paths', async () => {
    const unauthChecks: Array<[string, string]> = [
      ['GET', '/api/admin/state'],
      ['GET', '/api/admin/report.csv'],
      ['GET', '/api/admin/drivers/search?q=WB'],
      ['GET', '/api/driver/state'],
      ['POST', '/api/driver/toggle-online'],
      ['GET', '/api/user/state'],
      ['POST', '/api/user/wallet/add'],
      ['POST', '/api/sos'],
      ['POST', '/api/rides/YTR-1081/chat'],
      ['POST', '/api/auth/sse-ticket'],
      ['GET', '/api/sql/me'],
      ['GET', '/api/stream'],
      ['GET', '/api/stream?role=admin'],
      ['GET', '/api/nonexistent-endpoint-check'],
    ];

    for (const [method, reqPath] of unauthChecks) {
      const res = await apiJson(baseUrl, reqPath, { method });
      assert.equal(res.status, 401, `${method} ${reqPath} should return 401 unauthenticated`);
    }

    const forgedRes = await apiJson(baseUrl, '/api/admin/state', {
      token: 'forged00000000000000000000000000000000000000000000.deadbeefcafebabe',
    });
    assert.equal(forgedRes.status, 401);
  });

  test('Blocks Google auth bypass, unregistered phone takeover, and cross-role OTP replay', async () => {
    // Google endpoint without verified token must deny access
    const googleRes = await apiJson(baseUrl, '/api/auth/google', {
      method: 'POST',
      body: { email: 'attacker@evil.test', name: 'Attacker' },
    });
    assert.ok(googleRes.status === 503 || googleRes.status === 401);

    // Forged Firebase ID token must always be rejected with 401
    const forgedFbRes = await apiJson(baseUrl, '/api/auth/google', {
      method: 'POST',
      body: { firebaseIdToken: 'eyJhbGciOiJSUzI1NiIsImtpZCI6ImZha2UifQ.eyJlbWFpbCI6ImF0dGFja2VyQGV2aWwudGVzdCIsImVtYWlsX3ZlcmlmaWVkIjp0cnVlfQ.ZmFrZXNpZw' },
    });
    assert.equal(forgedFbRes.status, 401);

    // Unregistered mobile number cannot request login OTP or verify into primary account
    const unregOtp = await apiJson(baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { identifier: '+91 90000 12345', role: 'user' },
    });
    assert.equal(unregOtp.status, 404);

    const unregVerify = await apiJson(baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: { identifier: '+91 90000 12345', role: 'user', otp: '123456' },
    });
    assert.equal(unregVerify.status, 401);

    // Cross-role OTP replay: request OTP for Captain phone, attempt verification as Rider -> denied
    const drvOtp = await apiJson<{ demoOtp?: string }>(baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { identifier: '+91 98312 77801', role: 'driver' },
    });
    assert.equal(drvOtp.status, 200);
    assert.ok(drvOtp.data.demoOtp);

    const replayAsUser = await apiJson(baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: { identifier: '+91 98312 77801', role: 'user', otp: drvOtp.data.demoOtp },
    });
    assert.equal(replayAsUser.status, 401);
  });

  test('Enforces strict role-based boundaries and Admin credential claim/login flow', async () => {
    const userToken = await loginSeededUser(baseUrl, '+91 98301 44512', 'user');
    const driverToken = await loginSeededUser(baseUrl, '+91 98312 77801', 'driver');

    // User cannot access Admin or Driver endpoints
    assert.equal((await apiJson(baseUrl, '/api/admin/state', { token: userToken })).status, 403);
    assert.equal((await apiJson(baseUrl, '/api/admin/report.csv', { token: userToken })).status, 403);
    assert.equal((await apiJson(baseUrl, '/api/driver/state', { token: userToken })).status, 403);
    assert.equal(
      (await apiJson(baseUrl, '/api/driver/toggle-online', { method: 'POST', token: userToken, body: { isOnline: true } })).status,
      403
    );

    // Driver cannot access Admin or User endpoints
    assert.equal((await apiJson(baseUrl, '/api/admin/state', { token: driverToken })).status, 403);
    assert.equal((await apiJson(baseUrl, '/api/user/state', { token: driverToken })).status, 403);
    assert.equal((await apiJson(baseUrl, '/api/user/wallet/add', { method: 'POST', token: driverToken, body: { amount: 100 } })).status, 403);

    // Authenticated unknown API route returns JSON 404 (not SPA HTML fallback)
    const missingRoute = await apiJson(baseUrl, '/api/user/nonexistent', { token: userToken });
    assert.equal(missingRoute.status, 404);

    // Non-admin role cannot request admin@yatra OTP
    const nonAdminClaimOtp = await apiJson(baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { identifier: 'admin@yatra', role: 'user' },
    });
    assert.equal(nonAdminClaimOtp.status, 403);

    // Admin claim with Demo OTP works cleanly, and subsequent login with wrong passcode fails 401
    const admOtp = await apiJson<{ demoOtp?: string }>(baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { identifier: 'admin@yatra', role: 'admin', useDemoOtp: true },
    });
    assert.equal(admOtp.status, 200);
    assert.ok(admOtp.data.demoOtp);

    const admClaim = await apiJson<{ token?: string }>(baseUrl, '/api/auth/admin/claim', {
      method: 'POST',
      body: { email: 'admin@yatra', passcode: 'yatra-sec-99', otp: admOtp.data.demoOtp },
    });
    assert.equal(admClaim.status, 200);
    assert.ok(admClaim.data.token);

    // Admin token cannot call Rider/Captain-only routes
    assert.equal((await apiJson(baseUrl, '/api/user/state', { token: admClaim.data.token })).status, 403);
    assert.equal((await apiJson(baseUrl, '/api/driver/state', { token: admClaim.data.token })).status, 403);
    assert.equal((await apiJson(baseUrl, '/api/admin/state', { token: admClaim.data.token })).status, 200);

    // Wrong Admin passcode on subsequent login is denied
    const admOtp2 = await apiJson<{ demoOtp?: string }>(baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { identifier: 'admin@yatra', role: 'admin', useDemoOtp: true },
    });
    assert.equal(admOtp2.status, 200);
    const badAdmLogin = await apiJson(baseUrl, '/api/auth/admin/login', {
      method: 'POST',
      body: { email: 'admin@yatra', passcode: 'wrong-pass', otp: admOtp2.data.demoOtp },
    });
    assert.equal(badAdmLogin.status, 401);
  });

  test('Enforces per-object ride, chat, SOS ownership, KYC gating, and ride state machine', async () => {
    const userAToken = await loginSeededUser(baseUrl, '+91 98301 44512', 'user');
    const driverAToken = await loginSeededUser(baseUrl, '+91 98312 77801', 'driver');
    const driver2Token = await loginSeededUser(baseUrl, '+91 98318 22019', 'driver');

    // Register User B via WhatsApp registration OTP flow
    const regUserOtp = await apiJson<{ demoOtp?: string }>(baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { identifier: '+91 98111 22334', role: 'user', purpose: 'register_user' },
    });
    assert.equal(regUserOtp.status, 200);
    const regUser = await apiJson<{ token?: string }>(baseUrl, '/api/auth/user/register', {
      method: 'POST',
      body: {
        name: 'Vikram Roy',
        phone: '+91 98111 22334',
        otp: regUserOtp.data.demoOtp,
        areaName: 'Salt Lake, Kolkata',
      },
    });
    assert.equal(regUser.status, 200);
    const userBToken = regUser.data.token!;

    // Register unapproved Driver C and verify KYC PENDING gate blocks going online
    const regDrvOtp = await apiJson<{ demoOtp?: string }>(baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { identifier: '+91 98222 33445', role: 'driver', purpose: 'register_driver' },
    });
    assert.equal(regDrvOtp.status, 200);
    const regDrv = await apiJson<{ token?: string }>(baseUrl, '/api/auth/driver/register', {
      method: 'POST',
      body: {
        name: 'New Captain C',
        phone: '+91 98222 33445',
        otp: regDrvOtp.data.demoOtp,
        vehicleType: 'bike',
        vehicleName: 'Bajaj Pulsar',
        vehiclePlate: 'WB-12-X-9991',
      },
    });
    assert.equal(regDrv.status, 200);
    const pendingDriverToken = regDrv.data.token!;

    const goOnlineBlocked = await apiJson(baseUrl, '/api/driver/toggle-online', {
      method: 'POST',
      token: pendingDriverToken,
      body: { isOnline: true },
    });
    assert.equal(goOnlineBlocked.status, 403);

    // User A books a ride
    const bookRes = await apiJson<{ activeRide?: { id: string; startOtp: string } }>(
      baseUrl,
      '/api/user/rides/book',
      {
        method: 'POST',
        token: userAToken,
        body: {
          vehicleType: 'bike',
          pickup: { lat: 22.5646, lng: 88.3167, label: 'Shibpur Gate' },
          drop: { lat: 22.5797, lng: 88.4317, label: 'Salt Lake Sector V' },
          paymentMethod: 'upi',
        },
      }
    );
    assert.equal(bookRes.status, 200);
    const rideId = bookRes.data.activeRide!.id;
    const rideStartOtp = bookRes.data.activeRide!.startOtp;
    assert.match(rideStartOtp, /^\d{4}$/);

    // Pending driver cannot respond/accept ride
    assert.equal(
      (
        await apiJson(baseUrl, `/api/driver/rides/${rideId}/respond`, {
          method: 'POST',
          token: pendingDriverToken,
          body: { action: 'accept' },
        })
      ).status,
      403
    );

    // User B cannot cancel, rate, or chat on User A's ride
    assert.equal(
      (await apiJson(baseUrl, `/api/user/rides/${rideId}/cancel`, { method: 'POST', token: userBToken })).status,
      403
    );
    assert.equal(
      (await apiJson(baseUrl, `/api/user/rides/${rideId}/rate`, { method: 'POST', token: userBToken, body: { rating: 1 } })).status,
      403
    );
    assert.equal(
      (await apiJson(baseUrl, `/api/rides/${rideId}/chat`, { method: 'POST', token: userBToken, body: { text: 'hijack' } })).status,
      403
    );

    // Driver A accepts the ride; driver view must redact rider startOtp, shareToken, riderPhone
    const acceptRes = await apiJson<{ activeRide?: { id: string; startOtp: string; shareToken: string; riderPhone: string } }>(
      baseUrl,
      `/api/driver/rides/${rideId}/respond`,
      {
        method: 'POST',
        token: driverAToken,
        body: { action: 'accept' },
      }
    );
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.data.activeRide?.startOtp, '');
    assert.equal(acceptRes.data.activeRide?.shareToken, '');
    assert.equal(acceptRes.data.activeRide?.riderPhone, '');

    // Driver 2 (another approved driver) cannot start, move, complete, or chat on Driver A's ride
    assert.equal(
      (
        await apiJson(baseUrl, `/api/driver/rides/${rideId}/start`, {
          method: 'POST',
          token: driver2Token,
          body: { otp: rideStartOtp },
        })
      ).status,
      403
    );
    assert.equal(
      (await apiJson(baseUrl, `/api/driver/rides/${rideId}/move`, { method: 'POST', token: driver2Token })).status,
      403
    );
    assert.equal(
      (await apiJson(baseUrl, `/api/driver/rides/${rideId}/complete`, { method: 'POST', token: driver2Token })).status,
      403
    );
    assert.equal(
      (await apiJson(baseUrl, `/api/rides/${rideId}/chat`, { method: 'POST', token: driver2Token, body: { text: 'wrong driver' } })).status,
      403
    );

    // Driver A cannot complete trip before Start OTP verification
    assert.equal(
      (await apiJson(baseUrl, `/api/driver/rides/${rideId}/complete`, { method: 'POST', token: driverAToken })).status,
      409
    );

    // Driver A starts with Rider's Start OTP and completes once; replay completion returns 409
    assert.equal(
      (
        await apiJson(baseUrl, `/api/driver/rides/${rideId}/start`, {
          method: 'POST',
          token: driverAToken,
          body: { otp: rideStartOtp },
        })
      ).status,
      200
    );
    assert.equal(
      (await apiJson(baseUrl, `/api/driver/rides/${rideId}/complete`, { method: 'POST', token: driverAToken })).status,
      200
    );
    assert.equal(
      (await apiJson(baseUrl, `/api/driver/rides/${rideId}/complete`, { method: 'POST', token: driverAToken })).status,
      409
    );

    // User A cannot cancel a completed ride
    assert.equal(
      (await apiJson(baseUrl, `/api/user/rides/${rideId}/cancel`, { method: 'POST', token: userAToken })).status,
      409
    );

    // User A cannot rate/tip more than wallet balance (User A starts with 250; deduct wallet to 10 via wallet rides or check replay):
    // First valid rating succeeds, second rating replay fails 409
    assert.equal(
      (
        await apiJson(baseUrl, `/api/user/rides/${rideId}/rate`, {
          method: 'POST',
          token: userAToken,
          body: { rating: 5, tipAmount: 10 },
        })
      ).status,
      200
    );
    assert.equal(
      (
        await apiJson(baseUrl, `/api/user/rides/${rideId}/rate`, {
          method: 'POST',
          token: userAToken,
          body: { rating: 5, tipAmount: 50 },
        })
      ).status,
      409
    );

    // SOS ownership: User A triggers SOS; User B cannot update GPS or resolve User A's SOS
    const sosRes = await apiJson<{ alert?: { id: string } }>(baseUrl, '/api/sos', {
      method: 'POST',
      token: userAToken,
      body: { locationLabel: 'Howrah Bridge', lat: 22.5851, lng: 88.3468 },
    });
    assert.equal(sosRes.status, 200);
    const sosId = sosRes.data.alert!.id;

    assert.equal(
      (
        await apiJson(baseUrl, `/api/sos/${sosId}/location`, {
          method: 'POST',
          token: userBToken,
          body: { lat: 22.59, lng: 88.35 },
        })
      ).status,
      403
    );
    assert.equal(
      (await apiJson(baseUrl, `/api/user/sos/${sosId}/resolve`, { method: 'POST', token: userBToken })).status,
      403
    );
    assert.equal(
      (await apiJson(baseUrl, `/api/user/sos/${sosId}/resolve`, { method: 'POST', token: userAToken })).status,
      200
    );
  });

  test('Enforces single-use SSE tickets and token revocation on logout', async () => {
    const userToken = await loginSeededUser(baseUrl, '+91 98301 44512', 'user');

    // Acquire single-use SSE ticket
    const ticketRes = await apiJson<{ ticket?: string }>(baseUrl, '/api/auth/sse-ticket', {
      method: 'POST',
      token: userToken,
    });
    assert.equal(ticketRes.status, 200);
    const ticket = ticketRes.data.ticket!;
    assert.ok(ticket);

    // Connect with ticket once
    const controller = new AbortController();
    const streamRes = await fetch(`${baseUrl}/api/stream?ticket=${encodeURIComponent(ticket)}`, {
      signal: controller.signal,
    });
    assert.equal(streamRes.status, 200);
    controller.abort();

    // Replay same SSE ticket -> 401
    const replayRes = await apiJson(baseUrl, `/api/stream?ticket=${encodeURIComponent(ticket)}`);
    assert.equal(replayRes.status, 401);

    // Logout revokes token
    const logoutRes = await apiJson(baseUrl, '/api/auth/logout', {
      method: 'POST',
      token: userToken,
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await apiJson(baseUrl, '/api/user/state', { token: userToken });
    assert.equal(afterLogout.status, 401);
  });

  test('Enforces Email Code login, email registration, and cross-role/channel OTP isolation', async () => {
    // 1. Invalid email format is rejected (400)
    const invalidEmailReq = await apiJson(baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { identifier: 'not-an-email', role: 'user', channel: 'email' },
    });
    assert.equal(invalidEmailReq.status, 400);

    // 2. Non-admin role cannot request Admin Email OTP (403); invalid admin email rejected (400)
    const nonAdminEmailReq = await apiJson(baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { identifier: 'admin@yatra', role: 'user', channel: 'email', otpEmail: 'ops.admin@yatra.in' },
    });
    assert.equal(nonAdminEmailReq.status, 403);

    const badAdminOtpEmailReq = await apiJson(baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { identifier: 'admin@yatra', role: 'admin', channel: 'email', otpEmail: 'bad-email' },
    });
    assert.equal(badAdminOtpEmailReq.status, 400);

    // Admin requests Email OTP and logs in with passcode (cross-role verify-otp fails; wrong passcode fails; binds email)
    const adminEmailOtpReq = await apiJson<{ demoOtp?: string; channel?: string; maskedTarget?: string }>(
      baseUrl,
      '/api/auth/request-otp',
      {
        method: 'POST',
        body: { identifier: 'admin@yatra', role: 'admin', channel: 'email', otpEmail: 'ops.admin@yatra.in' },
      }
    );
    assert.equal(adminEmailOtpReq.status, 200);
    assert.equal(adminEmailOtpReq.data.channel, 'email');
    assert.ok(adminEmailOtpReq.data.demoOtp);

    const userRedeemAdminOtp = await apiJson(baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: { identifier: 'ops.admin@yatra.in', role: 'user', channel: 'email', otp: adminEmailOtpReq.data.demoOtp },
    });
    assert.equal(userRedeemAdminOtp.status, 401);

    const wrongPassAdminEmail = await apiJson(baseUrl, '/api/auth/admin/login', {
      method: 'POST',
      body: { email: 'admin@yatra', passcode: 'wrong-pass', otp: adminEmailOtpReq.data.demoOtp },
    });
    assert.equal(wrongPassAdminEmail.status, 401);

    const freshAdminEmailOtp = await apiJson<{ demoOtp?: string }>(baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { identifier: 'admin@yatra', role: 'admin', channel: 'email', otpEmail: 'ops.admin@yatra.in' },
    });
    assert.equal(freshAdminEmailOtp.status, 200);
    assert.ok(freshAdminEmailOtp.data.demoOtp);

    const adminEmailLogin = await apiJson<{ token?: string; role?: string }>(baseUrl, '/api/auth/admin/login', {
      method: 'POST',
      body: { email: 'admin@yatra', passcode: 'yatra-sec-99', otp: freshAdminEmailOtp.data.demoOtp },
    });
    assert.equal(adminEmailLogin.status, 200);
    assert.equal(adminEmailLogin.data.role, 'admin');
    assert.ok(adminEmailLogin.data.token);
    assert.equal((await apiJson(baseUrl, '/api/admin/state', { token: adminEmailLogin.data.token! })).status, 200);

    // Bound Admin OTP email cannot be hijacked via bootstrap otpEmail param on subsequent requests
    const hijackedEmailOtp = await apiJson<{ maskedTarget?: string; demoOtp?: string }>(
      baseUrl,
      '/api/auth/request-otp',
      {
        method: 'POST',
        body: { identifier: 'ops.admin@yatra.in', role: 'admin', channel: 'email', otpEmail: 'attacker@evil.test' },
      }
    );
    assert.equal(hijackedEmailOtp.status, 200);
    assert.ok(hijackedEmailOtp.data.maskedTarget?.endsWith('@yatra.in'));

    // Single-use replay of Admin Email OTP is rejected
    const replayAdminEmailLogin = await apiJson(baseUrl, '/api/auth/admin/login', {
      method: 'POST',
      body: { email: 'admin@yatra', passcode: 'yatra-sec-99', otp: freshAdminEmailOtp.data.demoOtp },
    });
    assert.equal(replayAdminEmailLogin.status, 401);

    // 3. Unregistered email login is denied (404)
    const unknownEmailReq = await apiJson(baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { identifier: 'nobody@example.com', role: 'user', channel: 'email' },
    });
    assert.equal(unknownEmailReq.status, 404);

    // 4. Seeded Rider Email Code login + cross-role replay blocked
    const riderOtpReq = await apiJson<{ demoOtp?: string; channel?: string; maskedTarget?: string }>(
      baseUrl,
      '/api/auth/request-otp',
      {
        method: 'POST',
        body: { identifier: 'ananya.sen@example.com', role: 'user', channel: 'email' },
      }
    );
    assert.equal(riderOtpReq.status, 200);
    assert.equal(riderOtpReq.data.channel, 'email');
    assert.ok(riderOtpReq.data.demoOtp);

    const crossRoleAttempt = await apiJson(baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: {
        identifier: 'ananya.sen@example.com',
        role: 'driver',
        channel: 'email',
        otp: riderOtpReq.data.demoOtp,
      },
    });
    assert.equal(crossRoleAttempt.status, 401);

    const riderVerify = await apiJson<{ token?: string; role?: string }>(baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: {
        identifier: 'ananya.sen@example.com',
        role: 'user',
        channel: 'email',
        otp: riderOtpReq.data.demoOtp,
      },
    });
    assert.equal(riderVerify.status, 200);
    assert.equal(riderVerify.data.role, 'user');
    assert.ok(riderVerify.data.token);

    // Replay of single-use email OTP fails
    const replayAttempt = await apiJson(baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: {
        identifier: 'ananya.sen@example.com',
        role: 'user',
        channel: 'email',
        otp: riderOtpReq.data.demoOtp,
      },
    });
    assert.equal(replayAttempt.status, 401);

    // 5. Seeded Captain Email Code login
    const captainOtpReq = await apiJson<{ demoOtp?: string }>(baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { identifier: 'rohan.das@yatra.in', role: 'driver', channel: 'email' },
    });
    assert.equal(captainOtpReq.status, 200);
    assert.ok(captainOtpReq.data.demoOtp);

    const captainVerify = await apiJson<{ token?: string; role?: string }>(baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: {
        identifier: 'rohan.das@yatra.in',
        role: 'driver',
        channel: 'email',
        otp: captainOtpReq.data.demoOtp,
      },
    });
    assert.equal(captainVerify.status, 200);
    assert.equal(captainVerify.data.role, 'driver');
    const drvState = await apiJson(baseUrl, '/api/driver/state', { token: captainVerify.data.token! });
    assert.equal(drvState.status, 200);

    // 6. Rider email registration without verified email OTP fails (401); duplicate email fails (409)
    const noOtpUserReg = await apiJson(baseUrl, '/api/auth/user/register', {
      method: 'POST',
      body: {
        name: 'Email Rider',
        email: 'email.rider1@example.com',
        verificationChannel: 'email',
      },
    });
    assert.equal(noOtpUserReg.status, 401);

    const dupUserEmailOtp = await apiJson(baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: {
        identifier: 'ananya.sen@example.com',
        role: 'user',
        purpose: 'register_user',
        channel: 'email',
      },
    });
    assert.equal(dupUserEmailOtp.status, 409);

    // Register two phone-less email-verified Riders and verify ride isolation between them
    const regUser1Otp = await apiJson<{ demoOtp?: string }>(baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: {
        identifier: 'email.rider1@example.com',
        role: 'user',
        purpose: 'register_user',
        channel: 'email',
      },
    });
    assert.equal(regUser1Otp.status, 200);

    const regUser1 = await apiJson<{ token?: string }>(baseUrl, '/api/auth/user/register', {
      method: 'POST',
      body: {
        name: 'Email Rider One',
        email: 'email.rider1@example.com',
        phone: '',
        verificationChannel: 'email',
        otp: regUser1Otp.data.demoOtp,
        areaName: 'Salt Lake, Kolkata',
      },
    });
    assert.equal(regUser1.status, 200);
    assert.ok(regUser1.data.token);

    const regUser2Otp = await apiJson<{ demoOtp?: string }>(baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: {
        identifier: 'email.rider2@example.com',
        role: 'user',
        purpose: 'register_user',
        channel: 'email',
      },
    });
    assert.equal(regUser2Otp.status, 200);

    const regUser2 = await apiJson<{ token?: string }>(baseUrl, '/api/auth/user/register', {
      method: 'POST',
      body: {
        name: 'Email Rider Two',
        email: 'email.rider2@example.com',
        phone: '',
        verificationChannel: 'email',
        otp: regUser2Otp.data.demoOtp,
      },
    });
    assert.equal(regUser2.status, 200);
    assert.ok(regUser2.data.token);

    const booked = await apiJson(baseUrl, '/api/user/rides/book', {
      method: 'POST',
      token: regUser1.data.token!,
      body: {
        vehicleType: 'bike',
        paymentMethod: 'cash',
        pickup: { lat: 22.5797, lng: 88.4317, label: 'Salt Lake Sec V' },
        drop: { lat: 22.5671, lng: 88.3588, label: 'Esplanade' },
      },
    });
    assert.equal(booked.status, 200);

    const rider2State = await apiJson<{ activeRide?: unknown }>(baseUrl, '/api/user/state', {
      token: regUser2.data.token!,
    });
    assert.equal(rider2State.status, 200);
    assert.equal(rider2State.data.activeRide, null);

    // 7. Captain registration via Email Code
    const regCapOtp = await apiJson<{ demoOtp?: string }>(baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: {
        identifier: 'email.captain1@yatra.in',
        role: 'driver',
        purpose: 'register_driver',
        channel: 'email',
      },
    });
    assert.equal(regCapOtp.status, 200);

    const regCap = await apiJson<{ token?: string; needsKyc?: boolean }>(baseUrl, '/api/auth/driver/register', {
      method: 'POST',
      body: {
        name: 'Email Captain One',
        email: 'email.captain1@yatra.in',
        phone: '',
        verificationChannel: 'email',
        otp: regCapOtp.data.demoOtp,
        vehicleType: 'bike',
        vehicleName: 'Honda Shine',
        vehiclePlate: 'WB-12-E-9001',
        areaName: 'Howrah, West Bengal',
      },
    });
    assert.equal(regCap.status, 200);
    assert.equal(regCap.data.needsKyc, true);
    assert.ok(regCap.data.token);

    const capState = await apiJson<{ driver?: { email?: string } }>(baseUrl, '/api/driver/state', {
      token: regCap.data.token!,
    });
    assert.equal(capState.status, 200);
    assert.equal(capState.data.driver?.email, 'email.captain1@yatra.in');
  });
});


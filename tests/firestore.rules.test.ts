import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';

describe('Firestore Security Rules & Blueprint Synchronicity (Dirty Dozen Verification)', () => {
  const rootDir = process.cwd();
  const rulesText = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
  const blueprint = JSON.parse(fs.readFileSync(path.join(rootDir, 'firebase-blueprint.json'), 'utf8')) as {
    entities: Record<
      string,
      {
        properties: Record<string, { maxLength?: number; pattern?: string }>;
        required?: string[];
      }
    >;
    firestore: Record<string, unknown>;
  };

  test('Enforces global default-deny, email verification, and PII isolation', () => {
    assert.match(rulesText, /rules_version\s*=\s*'2'/);
    assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
    assert.match(rulesText, /request\.auth\.token\.email_verified\s*==\s*true/);
    assert.match(rulesText, /match \/private\/\{docId\}/);
    assert.match(rulesText, /allow get:\s*if docId == 'info' && isValidId\(userId\) && \(isOwner\(userId\) \|\| isAdmin\(\)\)/);
  });

  test('Enforces Master Gate parent existence, ID regex guards, and server timestamps', () => {
    assert.match(rulesText, /id\.matches\('\^\[a-zA-Z0-9_\\\\-\]\+\$'\)/);
    assert.match(rulesText, /exists\(\/databases\/\$\(database\)\/documents\/users\/\$\(userId\)\)/);
    assert.match(
      rulesText,
      /exists\(\/databases\/\$\(database\)\/documents\/users\/\$\(userId\)\/savedRides\/\$\(incoming\(\)\.rideId\)\)/
    );
    assert.match(rulesText, /incoming\(\)\.createdAt\s*==\s*request\.time/);
    assert.match(rulesText, /incoming\(\)\.updatedAt\s*==\s*request\.time/);
    assert.match(rulesText, /incoming\(\)\.createdAt\s*==\s*existing\(\)\.createdAt/);
  });

  test('Blocks shadow fields, privilege escalation, terminal state tampering, and blanket list queries', () => {
    assert.ok(rulesText.includes('.keys().hasOnly('));
    assert.ok(rulesText.includes('affectedKeys().hasOnly('));
    assert.match(rulesText, /!\(existing\(\)\.status in \['COMPLETED', 'CANCELLED'\]\)/);
    assert.match(rulesText, /allow list:\s*if isVerified\(\) && resource\.data\.ownerId == request\.auth\.uid;/);
    assert.match(rulesText, /match \/admins\/\{adminId\}[\s\S]*allow create:[\s\S]*isAdmin\(\);/);
  });

  test('Synchronizes every entity maxLength constraint from firebase-blueprint.json into firestore.rules', () => {
    for (const [entityName, entity] of Object.entries(blueprint.entities)) {
      for (const [propName, prop] of Object.entries(entity.properties)) {
        if (typeof prop.maxLength === 'number' && !['createdAt', 'updatedAt'].includes(propName)) {
          assert.ok(
            rulesText.includes(`<= ${prop.maxLength}`),
            `Expected ${entityName}.${propName} maxLength (${prop.maxLength}) to be enforced in firestore.rules`
          );
        }
      }
    }
    assert.equal(Object.keys(blueprint.firestore).length, 6);
  });
});

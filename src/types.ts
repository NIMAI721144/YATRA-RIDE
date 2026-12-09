export type AppLang = 'en' | 'hi';
export type PortalRole = 'user' | 'driver' | 'admin';

export type VehicleType = 'bike' | 'toto' | 'car' | 'parcel';
export type PaymentMethod = 'upi' | 'cash' | 'wallet';
export type ParcelCategory = 'Documents' | 'Tiffin' | 'Medicine' | 'Gift';

export type RideStatus =
  | 'PENDING_DRIVER'
  | 'ACCEPTED'
  | 'ARRIVED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'SCHEDULED'
  | 'CANCELLED';

export type KycStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface LatLng {
  lat: number;
  lng: number;
  label: string;
}

export interface FareConfig {
  bikeBase: number;
  bikePerKm: number;
  totoBase: number;
  totoPerKm: number;
  carBase: number;
  carPerKm: number;
  parcelBase: number;
  parcelPerKm: number;
  noSurge: boolean;
}

export interface ChatMessage {
  id: string;
  senderRole: 'user' | 'driver' | 'support';
  senderName: string;
  type: 'text' | 'voice';
  text: string;
  durationSec?: number;
  channel?: 'in_app' | 'whatsapp';
  whatsappStatus?: 'SENT_CLOUD_API' | 'QUEUED_LOCAL_RELAY' | 'RECEIVED' | 'FAILED';
  timestamp: string;
}

export interface RideRecord {
  id: string;
  riderId?: string;
  riderPhone: string;
  riderName: string;
  driverId: string | null;
  driverName: string | null;
  driverPhone: string | null;
  driverPhoto: string | null;
  driverVehiclePlate: string | null;
  driverRating: number | null;
  isMohilaDriver: boolean;
  vehicleType: VehicleType;
  pickup: LatLng;
  drop: LatLng;
  distanceKm: number;
  durationMin: number;
  fare: number;
  driverPayout: number;
  paymentMethod: PaymentMethod;
  status: RideStatus;
  startOtp: string;
  mohilaSafety: boolean;
  isScheduled: boolean;
  scheduledFor: string | null;
  parcelCategory: ParcelCategory | null;
  parcelProofPhoto: string | null;
  driverCurrentPos: { lat: number; lng: number } | null;
  shareToken: string;
  rating: number | null;
  tipAmount: number;
  feedbackTag?: string | null;
  chat: ChatMessage[];
  createdAt: string;
  expiresAt: number | null;
}

export interface KycDocuments {
  aadhaar: string;
  licence: string;
  selfieUploaded: boolean;
  bankAccount: string;
  upiId: string;
  rcRequired: false;
  vehicleName?: string;
  locked?: boolean;
  submittedAt?: string;
}

export interface DriverProfile {
  id: string;
  name: string;
  phone: string;
  email?: string;
  photo: string;
  vehicleType: VehicleType;
  vehiclePlate: string;
  gender: 'M' | 'F';
  rating: number;
  kycStatus: KycStatus;
  kycDocs: KycDocuments;
  dailyFeePaid: boolean;
  accountStatus: 'ACTIVE' | 'INACTIVE' | 'BLOCKED';
  isOnline: boolean;
  currentPos: { lat: number; lng: number };
  areaName: string;
  earningsToday: number;
  earningsWeek: number;
  earningsMonth: number;
  walletBalance: number;
  ridesCompletedToday: number;
}

export type DriverPaymentType = 'RIDE_PAYOUT' | 'TIP' | 'DAILY_PASS' | 'WITHDRAWAL';

export interface DriverPaymentRecord {
  id: string;
  driverId: string;
  type: DriverPaymentType;
  amount: number;
  method: 'UPI' | 'CASH' | 'WALLET' | 'QR' | 'BANK';
  reference: string;
  description: string;
  status: 'CREDITED' | 'DEBITED' | 'SETTLED';
  createdAt: string;
}

export interface UserProfile {
  id: string;
  name: string;
  phone: string;
  email: string;
  walletBalance: number;
  homeLocation: LatLng;
  officeLocation: LatLng;
}

export interface PoliceStationInfo {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  distanceKm: number;
  phone: string;
  emergencyDial: string;
  source: 'google_places' | 'emergency_112';
  googleMapsUri?: string;
}

export interface PoliceDispatchRecord {
  dispatchId: string;
  stationName: string;
  stationAddress: string;
  stationPhone: string;
  emergencyDial: string;
  status: 'CONNECTED' | 'LIVE_SHARING' | 'RESOLVED';
  sharedCustomerName: string;
  sharedCustomerPhone: string;
  sharedLocationLabel: string;
  sharedLat: number;
  sharedLng: number;
  liveShareUrl: string;
  dispatchedAt: string;
  lastSyncedAt: string;
  pingCount: number;
}

export interface SosAlert {
  id: string;
  rideId: string | null;
  userId?: string;
  triggeredBy: 'user' | 'driver';
  personName: string;
  phone: string;
  locationLabel: string;
  lat: number;
  lng: number;
  accuracyMeters?: number;
  speedKmh?: number;
  heading?: number;
  lastUpdatedAt?: string;
  locationHistory?: Array<{
    lat: number;
    lng: number;
    timestamp: string;
  }>;
  status: 'OPEN' | 'RESOLVED';
  notifiedCaptainIds?: string[];
  notifiedCaptainsCount?: number;
  distanceKm?: number;
  nearestPoliceStation?: PoliceStationInfo;
  policeDispatch?: PoliceDispatchRecord;
  createdAt: string;
}

export type ComplaintCategory =
  | 'SAFETY'
  | 'FARE_BILLING'
  | 'DRIVER_BEHAVIOUR'
  | 'LOST_ITEM'
  | 'APP_PAYMENT'
  | 'OTHER';

export interface ComplaintItem {
  id: string;
  userId?: string;
  fromName: string;
  phone?: string;
  role: 'user' | 'driver';
  category?: ComplaintCategory;
  rideId?: string | null;
  subject: string;
  description?: string;
  adminReply?: string;
  status: 'OPEN' | 'IN_REVIEW' | 'RESOLVED';
  createdAt: string;
  updatedAt?: string;
}

export interface UserSupportThread {
  userId: string;
  userName: string;
  userPhone: string;
  messages: ChatMessage[];
  lastMessageAt: string;
}

export interface BroadcastMessage {
  id: string;
  title: string;
  body: string;
  target: 'ALL' | 'USERS' | 'DRIVERS';
  createdAt: string;
}

export interface DemandZone {
  id: string;
  name: string;
  demandLevel: 'HIGH' | 'BUSY' | 'STEADY';
  multiplierNote: string;
  lat: number;
  lng: number;
  activeRequests: number;
}

export interface WhatsAppConnectionStatus {
  mode: 'CLOUD_API_CONNECTED' | 'LOCAL_RELAY';
  businessNumber: string;
  phoneNumberId?: string;
  accessTokenConfigured?: boolean;
  maskedAccessToken?: string;
  maskedVerifyToken?: string;
  webhookUrl: string;
  webhookEnabled?: boolean;
  webhookPath?: string;
  webhookCallbackUrl?: string;
  verifyTokenConfigured: boolean;
  appSecretConfigured: boolean;
  requireWebhookSignature?: boolean;
  webhookFields?: string[];
  webhookAutoReplyEnabled?: boolean;
  webhookCustomerAutoReplyText?: string;
  webhookDriverAutoReplyText?: string;
  lastWebhookVerifyAt?: string | null;
  lastWebhookEventAt?: string | null;
  autoSyncCustomerSupport: boolean;
  autoSyncDriverSupport: boolean;
  autoSyncSosAlerts: boolean;
  otpEnabled: boolean;
  requireRegistrationOtp: boolean;
  adminDemoOtpEnabled?: boolean;
  otpTemplateName: string;
  otpTemplateLanguage?: 'en_US' | 'en' | 'hi';
  otpTemplateIncludeButton?: boolean;
  otpCodeLength: 4 | 6;
  otpExpiryMinutes: number;
  adminWhatsAppPhone: string;
  totalOtpSent: number;
  totalOutboundMessages: number;
  totalInboundMessages: number;
  lastEventAt: string | null;
}

export interface WhatsAppMessageRecord {
  id: string;
  wamid?: string;
  direction: 'INBOUND' | 'OUTBOUND';
  partyRole: 'user' | 'driver' | 'unknown';
  partyId?: string;
  partyName: string;
  phone: string;
  category:
    | 'SUPPORT_247'
    | 'COMPLAINT'
    | 'SOS_ALERT'
    | 'KYC_UPDATE'
    | 'RIDE_TRACKING'
    | 'DAILY_PASS'
    | 'OTP_LOGIN';
  text: string;
  deliveryStatus: 'SENT_CLOUD_API' | 'QUEUED_LOCAL_RELAY' | 'RECEIVED' | 'FAILED';
  metaStatus?: 'sent' | 'delivered' | 'read' | 'failed';
  source: 'whatsapp_webhook' | 'in_app_sync' | 'admin_console';
  timestamp: string;
}

export interface WhatsAppTrackedContact {
  key: string;
  role: 'user' | 'driver';
  id: string;
  name: string;
  phone: string;
  locationLabel: string;
  lat: number;
  lng: number;
  statusLabel: string;
  activeRideId?: string | null;
  activeRideSummary?: string | null;
  supportMessagesCount: number;
  lastWhatsAppAt?: string | null;
  whatsappMessages: WhatsAppMessageRecord[];
  // Driver tracked details
  vehicleType?: VehicleType;
  vehiclePlate?: string;
  kycStatus?: KycStatus;
  accountStatus?: 'ACTIVE' | 'INACTIVE' | 'BLOCKED';
  isOnline?: boolean;
  dailyFeePaid?: boolean;
  rating?: number;
  earningsToday?: number;
  ridesCompletedToday?: number;
  walletBalance?: number;
  // Customer tracked details
  homeLabel?: string;
  officeLabel?: string;
  activeSosId?: string | null;
  totalRidesCount?: number;
  openComplaintsCount?: number;
}

export interface UserPortalState {
  user: UserProfile;
  fares: FareConfig;
  activeRide: RideRecord | null;
  activeSosAlert?: SosAlert | null;
  history: RideRecord[];
  broadcasts: BroadcastMessage[];
  supportChat?: ChatMessage[];
  complaints?: ComplaintItem[];
  whatsappBusinessNumber?: string;
  whatsappCloudActive?: boolean;
  nearbyDrivers: Array<{
    id: string;
    name: string;
    vehicleType: VehicleType;
    lat: number;
    lng: number;
    isMohila: boolean;
  }>;
}

export interface EarningsSeriesPoint {
  label: string;
  income: number;
  rides: number;
  avgPerRide: number;
  isPeak?: boolean;
}

export interface PeakHourSlot {
  slotLabel: string;
  income: number;
  rides: number;
  isPeak: boolean;
  demandNote: string;
}

export interface DriverEarningsAnalytics {
  avgEarningsPerRide: number;
  bestDayLabel: string;
  bestHourSlot: string;
  dailyTrend: EarningsSeriesPoint[];
  weeklyTrend: EarningsSeriesPoint[];
  monthlyTrend: EarningsSeriesPoint[];
  peakHours: PeakHourSlot[];
}

export interface DailyFeePaymentRecord {
  id: string;
  driverId: string;
  driverName: string;
  vehiclePlate: string;
  paidDate: string;
  paidAt: string;
  method: 'UPI' | 'WALLET' | 'QR' | 'CASH' | 'ADMIN';
  amount: number;
  driverStatus: 'ACTIVE' | 'INACTIVE' | 'BLOCKED';
}

export interface ManualDailyFeeRequest {
  id: string;
  driverId: string;
  driverName: string;
  driverPhone: string;
  vehiclePlate: string;
  paymentMode: 'CASH' | 'UPI' | 'QR';
  referenceNote: string;
  amount: 15;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  createdAt: string;
}

export interface AdminPerformanceAnalytics {
  overallAvgRating: number;
  totalRatedRides: number;
  positiveFeedbackRate: number;
  dailyFeedbackTrends: Array<{
    dateIso: string;
    dayLabel: string;
    avgRating: number;
    positiveCount: number;
    needsReviewCount: number;
    totalCount: number;
  }>;
  ratingDistribution: Array<{
    stars: number;
    count: number;
  }>;
  feedbackTopics: Array<{
    topic: string;
    count: number;
    sentiment: 'positive' | 'attention';
  }>;
  averageRatingByVehicle: Array<{
    vehicleType: VehicleType;
    avgRating: number;
    driverCount: number;
    ratedRides: number;
  }>;
}

export interface DriverPortalState {
  driver: DriverProfile;
  fares: FareConfig;
  incomingRide: RideRecord | null;
  activeRide: RideRecord | null;
  pendingManualDailyRequest?: ManualDailyFeeRequest | null;
  nearbySosAlerts?: SosAlert[];
  riderHistory: RideRecord[];
  paymentHistory: DriverPaymentRecord[];
  earningsAnalytics: DriverEarningsAnalytics;
  demandZones: DemandZone[];
  broadcasts: BroadcastMessage[];
  supportChat: ChatMessage[];
  whatsappBusinessNumber?: string;
  whatsappCloudActive?: boolean;
}

export type AdminNotificationCategory =
  | 'SOS'
  | 'KYC_PENDING'
  | 'HIGH_CANCELLATION'
  | 'SYSTEM';

export type AdminNotificationSeverity = 'critical' | 'warning' | 'info';

export interface AdminNotification {
  id: string;
  category: AdminNotificationCategory;
  severity: AdminNotificationSeverity;
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
  resolved?: boolean;
  targetTab?: 'overview' | 'kyc' | 'daily15' | 'drivers' | 'comms' | 'whatsapp';
  sosId?: string;
  driverId?: string;
  rideId?: string;
  metadata?: {
    cancellationCount?: number;
    cancellationRatePct?: number;
    windowMinutes?: number;
    pendingKycCount?: number;
    locationLabel?: string;
    vehiclePlate?: string;
  };
}

export interface AdminPortalState {
  metrics: {
    totalDrivers: number;
    onlineDrivers: number;
    totalRides: number;
    totalIncome: number;
    dailyPaidCount: number;
    dailyUnpaidCount: number;
    dailyFeeRevenueToday: number;
    pendingKycCount: number;
  };
  fares: FareConfig;
  drivers: DriverProfile[];
  pendingKycDrivers: DriverProfile[];
  unpaidDailyDrivers: DriverProfile[];
  dailyFeePayments: DailyFeePaymentRecord[];
  manualDailyRequests: ManualDailyFeeRequest[];
  activeRides: RideRecord[];
  recentRides: RideRecord[];
  sosAlerts: SosAlert[];
  complaints: ComplaintItem[];
  userSupportThreads?: UserSupportThread[];
  whatsappBusiness?: WhatsAppConnectionStatus;
  whatsappMessages?: WhatsAppMessageRecord[];
  whatsappTrackedContacts?: WhatsAppTrackedContact[];
  broadcasts: BroadcastMessage[];
  performanceAnalytics: AdminPerformanceAnalytics;
  notifications: AdminNotification[];
  unreadNotificationsCount: number;
  cancellationStats: {
    cancelledLast15m: number;
    totalCancelled: number;
    cancellationRatePct: number;
    spikeActive: boolean;
  };
}

export interface AdminDriverLookupResult {
  matches: DriverProfile[];
  selectedDriver: DriverProfile | null;
  activeRide: RideRecord | null;
  tripHistory: RideRecord[];
  paymentHistory: DriverPaymentRecord[];
}

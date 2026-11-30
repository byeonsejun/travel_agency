export type {
  BookingStatus,
  TravelerRole,
  PaymentStatus,
  PaymentMethod,
} from "@prisma/client";

export type {
  SafeBooking,
  BookingDetail,
  BookingListItem,
  BookingRefundJob,
  CancelableBookingStatus,
} from "./model/types";

export { formatEventActor } from "./model/eventActor";

export {
  BOOKING_STATUS_LABEL,
  CANCEL_REASON_PRESETS,
  PAYMENT_METHOD_LABEL,
  BOOKING_PROGRESS_STEPS,
  TERM_KEYS,
} from "./model/constants";
export type { BookingProgressStep } from "./model/constants";

export {
  ALLOWED_TRANSITIONS,
  assertTransition,
  shouldReturnSeats,
  isCancelableByUser,
  InvalidTransitionError,
} from "./model/transitions";

export { CreateBookingSchema, TravelerSchema } from "./model/schemas";
export type { CreateBookingInput, TravelerInput } from "./model/schemas";

export {
  createBooking,
  transitionStatus,
  transitionStatusTx,
  cancelBookingByUser,
  cancelBookingByAgency,
  cancelBookingByAgencyTx,
} from "./api/mutations";

// 미결제 좌석 점유 만료 (결제 기한 30분)
export { PAYMENT_HOLD_MINUTES } from "./model/paymentHold";
export { listOverdueUnpaidBookings, expireUnpaidBooking } from "./api/expireUnpaid";

// 여행 완료 (귀국일 경과 → COMPLETED)
export { listFinishedTrips, completeFinishedTrip } from "./api/completeTrips";

export {
  getBookingById,
  listMyBookings,
  getBookingDetail,
  getBookingForRetry,
  listAllBookings,
  getAdminBookingDetail,
} from "./api/queries";
export type { AdminBookingListItem } from "./api/queries";

export {
  InsufficientCapacityError,
  DepartureNotSellableError,
  reserveSeats,
  releaseSeats,
} from "./api/seatLock";

export { ForbiddenError, PriceMismatchError } from "./api/errors";

export { computeTotalPrice } from "./api/pricing";

export { BookingStatusBadge } from "./ui/BookingStatusBadge";
export { BookingSummaryCard } from "./ui/BookingSummaryCard";
export { BookingEventTimeline } from "./ui/BookingEventTimeline";
export { BookingProgressBar } from "./ui/BookingProgressBar";

export { getBookingProgress } from "./model/progress";
export type {
  BookingProgress,
  BookingProgressStepState,
  BookingProgressStepView,
} from "./model/progress";

export { getBookingConfirmationEmailData } from "./api/getBookingConfirmationEmailData";
export type { BookingConfirmationEmailData } from "./api/getBookingConfirmationEmailData";

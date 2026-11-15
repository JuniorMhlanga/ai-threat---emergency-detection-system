export const DISPATCH_STATUS_TRANSITIONS = Object.freeze({
  requested: ['assigned', 'dispatched', 'cancelled'],
  assigned: ['dispatched', 'en_route', 'cancelled'],
  dispatched: ['en_route', 'completed', 'cancelled'],
  en_route: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
});

export const isDispatchTransitionAllowed = (currentStatus, nextStatus) =>
  DISPATCH_STATUS_TRANSITIONS[currentStatus]?.includes(nextStatus) ?? false;

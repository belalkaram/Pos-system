import { describe, expect, it } from 'vitest';
import { canChangeReservation, overlaps, upcomingFor, type Reservation } from './reservations';

const r = (p: Partial<Reservation>): Reservation => ({
  id: 'r', name: 'n', phone: '', guests: 2, tableId: 'T1', startsAt: '2027-01-01T20:00:00.000Z', durationMinutes: 90, status: 'booked', note: '', version: 1, ...p,
});

describe('reservation rules', () => {
  it('overlap: shared minutes only; back to back is fine', () => {
    const a = r({});
    expect(overlaps(a, r({ startsAt: '2027-01-01T21:00:00.000Z' }))).toBe(true);
    expect(overlaps(a, r({ startsAt: '2027-01-01T19:00:00.000Z', durationMinutes: 61 }))).toBe(true);
    expect(overlaps(a, r({ startsAt: '2027-01-01T21:30:00.000Z' }))).toBe(false);
    expect(overlaps(a, r({ startsAt: '2027-01-01T18:30:00.000Z' }))).toBe(false);
  });

  it('the notice appears before the time, stays until the booking ends, and only for waiting guests', () => {
    const at = (iso: string) => Date.parse(iso);
    const list = [r({ id: 'late', startsAt: '2027-01-01T22:00:00.000Z' }), r({})];
    expect(upcomingFor(list, 'T1', at('2027-01-01T16:00:00Z'))).toBeNull();
    expect(upcomingFor(list, 'T1', at('2027-01-01T19:00:00Z'))?.id).toBe('r');
    expect(upcomingFor(list, 'T1', at('2027-01-01T21:00:00Z'))?.id).toBe('r');
    expect(upcomingFor(list, 'T1', at('2027-01-01T21:45:00Z'))?.id).toBe('late');
    expect(upcomingFor(list, 'T2', at('2027-01-01T19:00:00Z'))).toBeNull();
    expect(upcomingFor([r({ status: 'seated' })], 'T1', at('2027-01-01T20:00:00Z'))).toBeNull();
  });

  it('status changes: a closed booking can only be reopened', () => {
    expect(canChangeReservation('booked', 'seated')).toBe(true);
    expect(canChangeReservation('seated', 'cancelled')).toBe(false);
    expect(canChangeReservation('cancelled', 'booked')).toBe(true);
    expect(canChangeReservation('cancelled', 'seated')).toBe(false);
  });
});

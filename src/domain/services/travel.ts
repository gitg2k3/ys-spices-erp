import type { Db } from '../types';
import { r2, sum } from '../core';
import { distanceM, hasFix } from './hr';

export interface Stop {
  at: string;
  label: string;
  lat: number;
  lng: number;
  km: number; // from the stop before
  minutes: number; // since the stop before
}

/**
 * A field employee's day as the places their phone reported: log in, visits done and log out.
 * shortcut: km are straight lines between stops, so shorter than the road; use a routing service for road km.
 */
export function dayRoute(db: Db, employeeId: string, date: string): { stops: Stop[]; km: number } {
  const points = [
    ...db.attendance
      .filter((a) => a.employeeId === employeeId && a.date === date)
      .flatMap((a) => [{ at: a.loginAt, label: 'Log in', fix: a.loginLoc }, ...(a.logoutAt ? [{ at: a.logoutAt, label: 'Log out', fix: a.logoutLoc }] : [])]),
    ...db.visits.filter((v) => v.employeeId === employeeId && v.date === date && v.doneAt).map((v) => ({ at: v.doneAt!, label: `${v.place}: ${v.purpose}`, fix: v.doneLoc })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const stops: Stop[] = [];
  for (const { at, label, fix } of points) {
    if (!hasFix(fix)) continue;
    const last = stops.at(-1);
    stops.push({ at, label, lat: fix.lat, lng: fix.lng, km: last ? r2(distanceM(last, fix) / 1000) : 0, minutes: last ? Math.round((Date.parse(at) - Date.parse(last.at)) / 60000) : 0 });
  }
  return { stops, km: r2(sum(stops.map((s) => s.km))) };
}

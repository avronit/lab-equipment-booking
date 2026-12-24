import test from 'node:test';
import assert from 'node:assert/strict';
import { createBrowserBooking, getBrowserStations } from '../src/browserApi.ts';
import { createLocalBooking, getLocalStations } from '../src/localApi.ts';

const original = {
  stations: [{ id: 45, name: 'Existing instrument', status: 'Available' }],
  bookings: [{ id: 1, stationId: 45, userName: 'Existing user', experimentName: 'Existing experiment', description: '', startDateTime: '2026-12-01T10:00:00', endDateTime: '2026-12-01T11:00:00' }]
};
const input = { stationId: 46, userName: 'User', experimentName: 'Experiment', description: '', startDateTime: '2026-12-02T10:00:00', endDateTime: '2026-12-02T11:00:00' };

test('browser-local storage adds and books the instrument without changing existing data', async () => {
  let stored = JSON.stringify(original);
  globalThis.localStorage = { getItem: () => stored, setItem: (_key, value) => { stored = value; } };
  assert.deepEqual((await getBrowserStations()).at(-1), { id: 46, name: 'C80 Mini Calvet', status: 'Available' });
  await createBrowserBooking(input);
  const saved = JSON.parse(stored);
  assert.deepEqual(saved.bookings[0], original.bookings[0]);
  assert.equal(saved.bookings[1].stationId, 46);
  assert.equal((await getBrowserStations()).filter(station => station.name === 'C80 Mini Calvet').length, 1);
});

test('a fresh browser-local installation includes the instrument', async () => {
  globalThis.localStorage = { getItem: () => null };
  const stations = await getBrowserStations();
  assert.equal(stations.filter(station => station.name === 'C80 Mini Calvet').length, 1);
  assert.equal(stations[stations.findIndex(station => station.name === 'C80 Calvet') + 1].name, 'C80 Mini Calvet');
});

test('an existing Mini Calvet retains its ID and status', async () => {
  const stations = [{ id: 8, name: 'C80 Mini Calvet', status: 'Maintenance' }];
  globalThis.localStorage = { getItem: () => JSON.stringify({ stations, bookings: [] }) };
  assert.deepEqual(await getBrowserStations(), stations);
});

test('desktop storage adds and books the instrument without changing existing data', async () => {
  let state = structuredClone(original);
  globalThis.window = { bookitLocal: {
    load: async () => structuredClone(state),
    nextBookingId: async () => 2,
    save: async updated => { state = structuredClone(updated); }
  } };
  assert.deepEqual((await getLocalStations()).at(-1), { id: 46, name: 'C80 Mini Calvet', status: 'Available' });
  await createLocalBooking(input);
  assert.deepEqual(state.bookings[0], original.bookings[0]);
  assert.equal(state.bookings[1].stationId, 46);
  assert.equal((await getLocalStations()).filter(station => station.name === 'C80 Mini Calvet').length, 1);
});

import { Booking, BookingInput, ReportRow, Station } from './types';
import { updateBookingState, validateBooking } from './bookingState';
import { addMiniCalvet } from './stations';

const key = 'lab-equipment-booking-state';
const defaultStations: Station[] = ['Sensys', 'C80 Calvet', 'Calvet DC', 'Alexsys', 'Themys LV', 'Themys', 'Labsys STA', 'STA449 Jupiter', 'DSC404', 'STA509 Jupiter', 'MicroDSC III', 'MicroDSC VII', 'DSC131', 'LFA467 HyperFlash', 'LFA467 HT HyperFlash', 'LFA427 HT HyperFlash', 'DIL L75 Horizontal', 'DIL L75 Vertical', 'DIL Vertical Combined with TGA-TOM', 'Levitation'].map((name, index) => ({ id: index + 1, name, status: 'Available' }));
type State = { stations: Station[]; bookings: Booking[] };
const load = (): State => { const stored = localStorage.getItem(key); const state: State = stored === null ? { stations: defaultStations, bookings: [] } : JSON.parse(stored) as State; return { ...state, stations: addMiniCalvet(state.stations) }; };
const save = (state: State) => localStorage.setItem(key, JSON.stringify(state));
export const getBrowserStations = async () => load().stations;
export const getBrowserBookings = async () => { const state = load(); return state.bookings.map(booking => ({ ...booking, station: state.stations.find(station => station.id === booking.stationId) })); };
export const createBrowserBooking = async (input: BookingInput) => { const state = load(); validateBooking(state, input); const booking: Booking = { ...input, id: state.bookings.reduce((max, current) => Math.max(max, current.id), 0) + 1, station: state.stations.find(station => station.id === input.stationId) }; save({ ...state, bookings: [...state.bookings, booking] }); return booking; };
export const updateBrowserBooking = async (id: number, input: BookingInput) => { const state = updateBookingState(load(), id, input); save(state); };
export const deleteBrowserBooking = async (id: number) => { const state = load(); save({ ...state, bookings: state.bookings.filter(booking => booking.id !== id) }); };
const report = async (byStation: boolean): Promise<ReportRow[]> => { const bookings = await getBrowserBookings(); const groups = new Map<string, ReportRow>(); bookings.forEach(booking => { const key = byStation ? booking.station?.name ?? 'Unknown equipment' : booking.userName; const current = groups.get(key) ?? { key, bookingCount: 0, totalUsageHours: 0, experimentName: booking.experimentName, description: booking.description, userName: booking.userName }; current.bookingCount += 1; current.totalUsageHours += (new Date(booking.endDateTime).getTime() - new Date(booking.startDateTime).getTime()) / 3600000; groups.set(key, current); }); return [...groups.values()]; };
export const getBrowserUserReport = () => report(false);
export const getBrowserStationReport = () => report(true);
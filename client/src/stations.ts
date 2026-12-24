import { Station } from './types';

export function addMiniCalvet(stations: Station[]): Station[] {
  if (stations.some(station => station.name === 'C80 Mini Calvet')) return stations;
  const id = stations.reduce((max, station) => Math.max(max, station.id), 0) + 1;
  const calvetIndex = stations.findIndex(station => station.name === 'C80 Calvet');
  const insertAt = calvetIndex === -1 ? stations.length : calvetIndex + 1;
  return [...stations.slice(0, insertAt), { id, name: 'C80 Mini Calvet', status: 'Available' }, ...stations.slice(insertAt)];
}

// A FULL JOIN makes both sides nullable: a city is null for a flight with no origin airport, a number is null for an airport with no departing flight.
// The statement has a row of each kind, and both print a null.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { airportsAndFlights } from './src/airports-and-flights.sql'
import { addAirport, addFlight } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export async function program(db: PgDb): Promise<string[]> {
  await addAirport(db, { code: 'AMS', city: 'Amsterdam' })
  await addAirport(db, { code: 'KEF', city: 'Reykjavik' })
  await addAirport(db, { code: 'LIS', city: 'Lisbon' })
  await addFlight(db, { number: 'KX101', origin: 'AMS', destination: 'LIS', seats: 180 })
  await addFlight(db, { number: 'KX900', origin: null, destination: 'KEF', seats: 96 })
  return (await airportsAndFlights(db, {})).map(show)
}

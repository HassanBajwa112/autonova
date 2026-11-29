import { sql } from '../db/client.ts';

export interface Appointment {
  id: string;
  date: string;
  time: string;
  status: 'booked' | 'completed' | 'cancelled';
  bookedBy: string;
  applicationId: string | null;
}

/** Book a slot. Throws a unique violation (see isUniqueViolation) if someone already took it. */
export const createAppointment = async (input: { date: string; time: string; bookedBy: string }): Promise<Appointment> => {
  const [row] = await sql<Appointment[]>`
    insert into appointments ${sql(input, 'date', 'time', 'bookedBy')}
    returning id, date, time, status, booked_by, application_id`;
  return row!;
};

export const attachApplication = async (appointmentId: string, applicationId: string) => {
  await sql`update appointments set application_id = ${applicationId} where id = ${appointmentId}`;
};

export const deleteAppointment = async (id: string) => {
  await sql`delete from appointments where id = ${id}`;
};

export const deleteAppointmentsForApplication = async (applicationId: string) => {
  await sql`delete from appointments where application_id = ${applicationId}`;
};

export const completeAppointmentsForApplication = async (applicationId: string) => {
  await sql`update appointments set status = 'completed' where application_id = ${applicationId}`;
};

export const deleteAllAppointments = async () => {
  await sql`delete from appointments`;
};

export const bookedTimes = async (date: string): Promise<string[]> =>
  (await sql<{ time: string }[]>`select time from appointments where date = ${date}`).map((row) => row.time);

/** Staff view: booked appointments with who booked them and which application they belong to. */
export const listAppointments = async (range: { from?: string; to?: string }) => {
  const rows = await sql<
    {
      id: string; date: string; time: string; status: string;
      bookedById: string; bookedByName: string;
      applicationId: string | null; applicationPublicId: string | null; applicationStatus: string | null;
      vehicleMake: string | null; vehicleModel: string | null;
    }[]
  >`
    select a.id, a.date, a.time, a.status,
           u.id as booked_by_id, u.full_name as booked_by_name,
           p.id as application_id, p.application_id as application_public_id, p.status as application_status,
           p.vehicle_make, p.vehicle_model
    from appointments a
    join users u on u.id = a.booked_by
    left join applications p on p.id = a.application_id
    where true
      ${range.from ? sql`and a.date >= ${range.from}` : sql``}
      ${range.to ? sql`and a.date <= ${range.to}` : sql``}
    order by a.date, a.time
    limit 500`;
  return rows.map((r) => ({
    id: r.id,
    date: r.date,
    time: r.time,
    status: r.status,
    bookedBy: { id: r.bookedById, fullName: r.bookedByName },
    application: r.applicationId
      ? { id: r.applicationId, applicationId: r.applicationPublicId, status: r.applicationStatus, vehicle: { make: r.vehicleMake, model: r.vehicleModel } }
      : null,
  }));
};

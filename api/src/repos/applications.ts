import type { ApplicationStatus, FuelType, VehicleClass } from '@taxtron/shared';
import { sql, likePattern, fields } from '../db/client.ts';

export interface ApplicationVehicle {
  make: string;
  model: string;
  variant: string | null;
  modelYear: number;
  engineCC: number;
  fuelType: FuelType;
  color: string;
  vehicleClass: VehicleClass;
  chassisNumber: string;
  engineNumber: string;
}

export interface Applicant {
  id: string;
  fullName: string;
  fatherName: string | null;
  cnic: string;
  email: string;
  phone: string | null;
}

export interface Application {
  id: string;
  applicationId: string;
  inspectionId: string;
  applicantId: string;
  applicantWallet: string;
  vehicle: ApplicationVehicle;
  source: 'catalog' | 'manual';
  appointment: { date: string; time: string };
  status: ApplicationStatus;
  plate: string | null;
  totalFeePkr: number | null;
  registrationYear: number | null;
  inspectorNotes: string | null;
  rejectionReason: string | null;
  reviewedBy: string | null;
  approvalTxHash: string | null;
  approvedAt: Date | null;
  tokenId: number | null;
  registrationTxHash: string | null;
  registeredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  applicant: Applicant;
}

/** An application joined with its applicant, as one flat row. */
interface Row {
  id: string; applicationId: string; inspectionId: string; applicantId: string; applicantWallet: string;
  vehicleMake: string; vehicleModel: string; vehicleVariant: string | null; vehicleModelYear: number; vehicleEngineCc: number;
  vehicleFuelType: FuelType; vehicleColor: string; vehicleClass: VehicleClass; vehicleChassisNumber: string; vehicleEngineNumber: string;
  source: 'catalog' | 'manual'; appointmentDate: string; appointmentTime: string; status: ApplicationStatus;
  plate: string | null; totalFeePkr: number | null; registrationYear: number | null; inspectorNotes: string | null; rejectionReason: string | null;
  reviewedBy: string | null; approvalTxHash: string | null; approvedAt: Date | null; tokenId: number | null;
  registrationTxHash: string | null; registeredAt: Date | null; createdAt: Date; updatedAt: Date;
  userFullName: string; userFatherName: string | null; userCnic: string; userEmail: string; userPhone: string | null;
}

const toApplication = (r: Row): Application => ({
  id: r.id,
  applicationId: r.applicationId,
  inspectionId: r.inspectionId,
  applicantId: r.applicantId,
  applicantWallet: r.applicantWallet,
  vehicle: {
    make: r.vehicleMake,
    model: r.vehicleModel,
    variant: r.vehicleVariant,
    modelYear: r.vehicleModelYear,
    engineCC: r.vehicleEngineCc,
    fuelType: r.vehicleFuelType,
    color: r.vehicleColor,
    vehicleClass: r.vehicleClass,
    chassisNumber: r.vehicleChassisNumber,
    engineNumber: r.vehicleEngineNumber,
  },
  source: r.source,
  appointment: { date: r.appointmentDate, time: r.appointmentTime },
  status: r.status,
  plate: r.plate,
  totalFeePkr: r.totalFeePkr,
  registrationYear: r.registrationYear,
  inspectorNotes: r.inspectorNotes,
  rejectionReason: r.rejectionReason,
  reviewedBy: r.reviewedBy,
  approvalTxHash: r.approvalTxHash,
  approvedAt: r.approvedAt,
  tokenId: r.tokenId,
  registrationTxHash: r.registrationTxHash,
  registeredAt: r.registeredAt,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  applicant: { id: r.applicantId, fullName: r.userFullName, fatherName: r.userFatherName, cnic: r.userCnic, email: r.userEmail, phone: r.userPhone },
});

const SELECT = () => sql`
  select a.*, u.full_name as user_full_name, u.father_name as user_father_name, u.cnic as user_cnic, u.email as user_email, u.phone as user_phone
  from applications a join users u on u.id = a.applicant_id`;

export interface NewApplication {
  applicationId: string;
  inspectionId: string;
  applicantId: string;
  applicantWallet: string;
  totalFeePkr?: number;
  vehicle: Omit<ApplicationVehicle, 'variant'> & { variant?: string | null };
  source: 'catalog' | 'manual';
  appointment: { date: string; time: string };
}

export const createApplication = async (input: NewApplication): Promise<Application> => {
  const v = input.vehicle;
  const [created] = await sql<{ id: string }[]>`
    insert into applications ${sql(
      {
        applicationId: input.applicationId,
        inspectionId: input.inspectionId.toLowerCase(),
        applicantId: input.applicantId,
        applicantWallet: input.applicantWallet.toLowerCase(),
        totalFeePkr: input.totalFeePkr,
        vehicleMake: v.make,
        vehicleModel: v.model,
        vehicleVariant: v.variant,
        vehicleModelYear: v.modelYear,
        vehicleEngineCc: v.engineCC,
        vehicleFuelType: v.fuelType,
        vehicleColor: v.color,
        vehicleClass: v.vehicleClass,
        vehicleChassisNumber: v.chassisNumber.toUpperCase(),
        vehicleEngineNumber: v.engineNumber.toUpperCase(),
        source: input.source,
        appointmentDate: input.appointment.date,
        appointmentTime: input.appointment.time,
      },
    )}
    returning id`;
  return (await findApplicationById(created!.id))!;
};

export const findApplicationById = async (id: string): Promise<Application | undefined> => {
  const [row] = await sql<Row[]>`${SELECT()} where a.id = ${id}`;
  return row && toApplication(row);
};

/** By the public reference, e.g. APP-2026-00001. */
export const findApplication = async (applicationId: string): Promise<Application | undefined> => {
  const [row] = await sql<Row[]>`${SELECT()} where a.application_id = ${applicationId}`;
  return row && toApplication(row);
};

export const findApplicationByInspectionId = async (inspectionId: string): Promise<Application | undefined> => {
  const [row] = await sql<Row[]>`${SELECT()} where a.inspection_id = ${inspectionId.toLowerCase()}`;
  return row && toApplication(row);
};

export const listApplicationsOf = async (applicantId: string): Promise<Application[]> =>
  (await sql<Row[]>`${SELECT()} where a.applicant_id = ${applicantId} order by a.created_at desc`).map(toApplication);

/** The staff inspection queue, optionally filtered by status and a search over reference, plate, chassis and applicant. */
export const listApplicationsForStaff = async (opts: { status?: string; q?: string }): Promise<Application[]> => {
  const pattern = opts.q ? likePattern(opts.q) : undefined;
  const rows = await sql<Row[]>`
    ${SELECT()}
    where true
      ${opts.status ? sql`and a.status = ${opts.status}` : sql``}
      ${
        pattern
          ? sql`and (a.application_id ilike ${pattern} or a.plate ilike ${pattern} or a.vehicle_chassis_number ilike ${pattern}
                     or u.full_name ilike ${pattern} or u.cnic ilike ${pattern})`
          : sql``
      }
    order by a.created_at desc
    limit 200`;
  return rows.map(toApplication);
};

export type ApplicationPatch = Partial<{
  status: ApplicationStatus;
  plate: string | undefined;
  inspectorNotes: string | undefined;
  rejectionReason: string | undefined;
  reviewedBy: string | undefined;
  approvalTxHash: string;
  approvedAt: Date;
  tokenId: number;
  registrationTxHash: string;
  registeredAt: Date;
  registrationYear: number;
}>;

/** Change some fields. A key set to `undefined` is cleared (stored as NULL). */
export const updateApplication = async (id: string, patch: ApplicationPatch) => {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  await sql`update applications set ${fields(patch, ...keys)} where id = ${id}`;
};

export const deleteApplication = async (id: string) => {
  await sql`delete from applications where id = ${id}`;
};

export const deleteAllApplications = async () => {
  await sql`delete from applications`;
};

/** Is this chassis part of an application that is still in progress or finished? */
export const chassisHasActiveApplication = async (chassisNumber: string, exceptApplicationId?: string): Promise<boolean> => {
  const [row] = await sql<{ present: boolean }[]>`
    select exists (
      select 1 from applications
      where vehicle_chassis_number = ${chassisNumber}
        and status in ('submitted', 'approved', 'registered')
        ${exceptApplicationId ? sql`and application_id <> ${exceptApplicationId}` : sql``}
    ) as present`;
  return row!.present;
};

export const plateIsReserved = async (plate: string, exceptApplicationId?: string): Promise<boolean> => {
  const [row] = await sql<{ present: boolean }[]>`
    select exists (
      select 1 from applications where plate = ${plate}
      ${exceptApplicationId ? sql`and application_id <> ${exceptApplicationId}` : sql``}
    ) as present`;
  return row!.present;
};

export const applicationCountsByStatus = async (): Promise<Record<string, number>> => {
  const rows = await sql<{ status: string; count: number }[]>`select status, count(*)::int as count from applications group by status`;
  return Object.fromEntries(rows.map((r) => [r.status, r.count]));
};

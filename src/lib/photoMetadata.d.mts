export function normalizeCaptureTime(raw: unknown): string | null;
export function validCoordinate(latitude: unknown, longitude: unknown): latitude is number;
export function parseLocation(value: string | undefined): [number, number] | undefined;
export function photoCoordinate(photo: {
  geo?: { latitude?: number; longitude?: number };
  location?: string;
}): [number, number] | undefined;

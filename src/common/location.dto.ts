import { IsLatitude, IsLongitude } from 'class-validator';
import { Errors } from './errors';
import { inBenin } from '../modules/delivery/pricing';

/** Position GPS relevée par l'application (épingle sur la carte). */
export class LocationDto {
  /** Latitude en degrés décimaux, par exemple 6.3654 */
  @IsLatitude()
  latitude: number;

  /** Longitude en degrés décimaux, par exemple 2.4183 */
  @IsLongitude()
  longitude: number;
}

/** Refuse une position hors du Bénin : le plus souvent latitude et longitude inversées. */
export function checkedLocation(loc: LocationDto | undefined): { latitude: number; longitude: number } | undefined {
  if (!loc) return undefined;
  if (!inBenin(loc)) throw Errors.badRequest('LOCATION_OUT_OF_AREA', 'Cette position est hors du Bénin. Vérifiez l’épingle (latitude et longitude inversées ?).');
  return { latitude: loc.latitude, longitude: loc.longitude };
}

/**
 * Claim del usuario en Firebase (setCustomUserClaims): tiene la verificación en dos pasos. Con él,
 * FirebaseAuthGuard solo acepta sesiones abiertas con custom token, que el backend da después del
 * código (sign_in_provider "custom"). Un login con solo la contraseña directo contra Firebase no entra.
 */
export const CLAIM_DOS_PASOS_ACTIVA = 'dosPasosActiva';

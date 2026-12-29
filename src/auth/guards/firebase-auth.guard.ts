import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { CLAIM_DOS_PASOS_ACTIVA } from '../dos-pasos/claims';
import { Request } from 'express';
import { FIREBASE_ADMIN } from '../firebase-admin.provider';

export interface AuthenticatedRequest extends Request {
  user: { uid: string; email: string };
}

// Verifica el idToken de Firebase (Bearer) contra Firebase Auth. Reemplaza, del
// lado servidor, lo que antes garantizaba implícitamente el SDK de cliente al tener
// una sesión activa.
@Injectable()
export class FirebaseAuthGuard implements CanActivate {
  constructor(@Inject(FIREBASE_ADMIN) private readonly firebaseApp: App) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = request.headers.authorization;

    if (!authHeader?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Falta el token de autenticación.');
    }

    const idToken = authHeader.slice('Bearer '.length);

    let decoded: DecodedIdToken;
    try {
      decoded = await getAuth(this.firebaseApp).verifyIdToken(idToken);
    } catch {
      throw new UnauthorizedException('Token inválido o expirado.');
    }

    // Con verificación en dos pasos, solo valen las sesiones que pasaron el código (las abre el
    // backend con custom token). Así un login con solo la contraseña directo contra Firebase no entra.
    if (decoded[CLAIM_DOS_PASOS_ACTIVA] === true && decoded.firebase?.sign_in_provider !== 'custom') {
      throw new UnauthorizedException({
        code: 'auth/2fa-required',
        message: 'Volvé a iniciar sesión con tu código de verificación.',
      });
    }

    request.user = { uid: decoded.uid, email: decoded.email ?? '' };
    return true;
  }
}

import { BadRequestException } from '@nestjs/common';
import { validarRango } from './time-entries.service';

describe('validarRango', () => {
  it('sin bordes devuelve el rango vacío (toda la historia)', () => {
    expect(validarRango({})).toEqual({ desde: undefined, hasta: undefined });
    expect(validarRango({ desde: '', hasta: ' ' })).toEqual({ desde: undefined, hasta: undefined });
  });

  it('acepta fechas yyyy-MM-dd', () => {
    expect(validarRango({ desde: '2026-12-01', hasta: '2026-12-31' })).toEqual({
      desde: '2026-12-01',
      hasta: '2026-12-31',
    });
    expect(validarRango({ desde: '2026-12-01' })).toEqual({ desde: '2026-12-01', hasta: undefined });
  });

  it('rechaza formatos inválidos o un rango invertido', () => {
    expect(() => validarRango({ desde: '2026-12' })).toThrow(BadRequestException);
    expect(() => validarRango({ hasta: "2026-12-01' OR 1=1" })).toThrow(BadRequestException);
    expect(() => validarRango({ desde: '2026-12-31', hasta: '2026-12-01' })).toThrow(BadRequestException);
  });
});

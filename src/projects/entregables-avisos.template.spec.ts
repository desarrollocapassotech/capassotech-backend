import { avisoDelDia } from './entregables-avisos.template';

describe('avisoDelDia', () => {
  it('avisa una semana antes, 3 días antes y el mismo día', () => {
    expect(avisoDelDia(7)).toBe('semana');
    expect(avisoDelDia(3)).toBe('tres-dias');
    expect(avisoDelDia(0)).toBe('hoy');
  });

  it('no avisa los otros días antes del vencimiento', () => {
    for (const dias of [30, 8, 6, 5, 4, 2, 1])
      expect(avisoDelDia(dias)).toBeNull();
  });

  it('vencido: al día siguiente y después una vez por semana', () => {
    expect(avisoDelDia(-1)).toBe('vencido');
    expect(avisoDelDia(-8)).toBe('vencido');
    expect(avisoDelDia(-15)).toBe('vencido');
    for (const dias of [-2, -7, -9, -14]) expect(avisoDelDia(dias)).toBeNull();
  });
});

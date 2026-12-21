import {
  MAXIMO_ABIERTAS,
  asuntoFinDeSprint,
  htmlFinDeSprint,
} from './sprint-avisos.template';

const base = {
  sprint: 'VTO Sprint 3',
  proyecto: 'Vialto',
  fin: '2026-12-22',
  objetivo: '',
  terminadas: 2,
  abiertas: [
    {
      codigo: 'VTO-1',
      titulo: 'Uno <b>',
      estado: 'En curso',
      responsable: null,
    },
  ],
  url: 'https://tracker/tareas?proyecto=p1',
};

describe('aviso de fin de sprint', () => {
  it('asunto con sprint y proyecto', () => {
    expect(asuntoFinDeSprint(base)).toBe(
      'Mañana termina VTO Sprint 3 (Vialto)',
    );
  });

  it('lista las abiertas escapadas y cuenta las terminadas', () => {
    const html = htmlFinDeSprint(base);
    expect(html).toContain('queda 1 tarea sin terminar');
    expect(html).toContain('2 de 3');
    expect(html).toContain('Uno &lt;b&gt;');
    expect(html).toContain('Sin asignar');
  });

  it('sin abiertas no muestra la lista', () => {
    const html = htmlFinDeSprint({ ...base, abiertas: [] });
    expect(html).toContain('todas sus tareas están terminadas');
    expect(html).not.toContain('Sin terminar');
  });

  it('resume las que pasan del máximo', () => {
    const abiertas = Array.from({ length: MAXIMO_ABIERTAS + 3 }, (_, i) => ({
      codigo: `VTO-${i}`,
      titulo: `T${i}`,
      estado: 'Por hacer',
      responsable: 'Ana',
    }));
    expect(htmlFinDeSprint({ ...base, abiertas })).toContain('Y 3 más');
  });
});

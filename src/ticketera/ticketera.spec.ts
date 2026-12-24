import {
  COLUMNAS_POR_DEFECTO,
  categoriaDeEstado,
  esCategoria,
  fechasDeSprint,
  nombreDeSprint,
  nombreValido,
  sumarDias,
  codigoDe,
  contentDisposition,
  esEstado,
  esPrioridad,
  esTipo,
  nivelDe,
  tipoDelPadre,
  extensionDe,
  fechaValida,
  interesados,
  nombreDeArchivo,
  normalizarCodigo,
  ponerMenciones,
  posicionValida,
  separarMenciones,
  tipoDeAdjunto,
} from './ticketera';
import { sanearHtml } from '../documentos/documentos';
import {
  correoDeAsignacion,
  correoDeCambioDeEstado,
  correoDeComentario,
  textoPlano,
} from './ticketera.templates';

describe('ticketera: reglas', () => {
  it('arma y lee el código del ticket', () => {
    expect(codigoDe('VTO', 12)).toBe('VTO-12');
    expect(normalizarCodigo('VTO-12')).toBe('VTO-12');
    expect(normalizarCodigo(' vto-7 ')).toBe('VTO-7');
    expect(normalizarCodigo('TK-3')).toBe('TK-3');
    expect(normalizarCodigo('PR-012')).toBe('PR-12');
    expect(normalizarCodigo('VTO-0')).toBeNull();
    expect(normalizarCodigo('1A-2')).toBeNull();
    expect(normalizarCodigo('VTO-')).toBeNull();
    expect(normalizarCodigo(12)).toBeNull();
  });

  it('acepta solo los estados y prioridades fijos', () => {
    expect(esEstado('en_revision')).toBe(true);
    expect(esEstado('cerrado')).toBe(false);
    expect(esPrioridad('urgente')).toBe(true);
    expect(esPrioridad('critica')).toBe(false);
  });

  it('valida la fecha límite', () => {
    expect(fechaValida(undefined)).toBeUndefined();
    expect(fechaValida(null)).toEqual({ fecha: null });
    expect(fechaValida('')).toEqual({ fecha: null });
    expect(fechaValida('2026-12-31')).toEqual({ fecha: '2026-12-31' });
    expect(fechaValida('2026-02-30')).toEqual({ error: 'La fecha no existe.' });
    expect(fechaValida('31/12/2026')).toHaveProperty('error');
  });

  it('valida la posición en la columna', () => {
    expect(posicionValida(1.5)).toBe(1.5);
    expect(posicionValida(-3)).toBe(-3);
    expect(posicionValida(Number.NaN)).toBeNull();
    expect(posicionValida('2')).toBeNull();
  });

  it('limpia el nombre y elige el tipo del adjunto', () => {
    expect(extensionDe('Informe.PDF')).toBe('pdf');
    expect(extensionDe('sin-extension')).toBe('');
    expect(tipoDeAdjunto('foto.jpeg')).toBe('image/jpeg');
    // Lo desconocido (incluido HTML) baja como binario, nunca se interpreta.
    expect(tipoDeAdjunto('pagina.html')).toBe('application/octet-stream');
    expect(nombreDeArchivo('../../etc/passwd')).toBe('.._.._etc_passwd');
    expect(nombreDeArchivo('a"b\n.txt')).toBe('ab.txt');
    expect(nombreDeArchivo('   ')).toBe('archivo');
  });

  it('arma un Content-Disposition seguro con acentos', () => {
    const h = contentDisposition('Presupuesto año (1).pdf');
    expect(h).toContain('attachment;');
    expect(h).toContain('filename="Presupuesto a_o (1).pdf"');
    expect(h).toContain(
      "filename*=UTF-8''Presupuesto%20a%C3%B1o%20%281%29.pdf",
    );
  });

  it('avisa sin repetir y sin quien hizo el cambio', () => {
    expect(interesados(['a', 'b', 'a', null], 'b')).toEqual(['a']);
    expect(interesados([null, undefined], null)).toEqual([]);
  });
});

describe('ticketera: tipo', () => {
  it('acepta épica, historia y los cinco tipos de subtarea', () => {
    for (const t of [
      'epica',
      'historia',
      'desarrollo',
      'bug',
      'testing',
      'reunion',
      'analisis',
    ]) {
      expect(esTipo(t)).toBe(true);
    }
    expect(esTipo('tarea')).toBe(false);
    expect(esTipo(undefined)).toBe(false);
  });

  it('épica > historia > subtarea', () => {
    expect(tipoDelPadre('epica')).toBeNull();
    expect(tipoDelPadre('historia')).toBe('epica');
    expect(tipoDelPadre('bug')).toBe('historia');
    expect(tipoDelPadre('reunion')).toBe('historia');
    expect(nivelDe('epica')).toBe(0);
    expect(nivelDe('historia')).toBe(1);
    expect(nivelDe('testing')).toBe(2);
  });

  it('nombra el bug en el mail', () => {
    const html = correoDeCambioDeEstado({
      codigo: 'TK-9',
      titulo: 'Se cae',
      proyecto: 'Vialto',
      enlace: 'https://tracker.capasso.tech/tareas/y',
      tipo: 'bug',
      quien: 'Ana',
      antes: 'Por hacer',
      ahora: 'En curso',
    });
    expect(html).toContain(
      'Ana pasó este bug de Vialto de Por hacer a En curso.',
    );
    expect(html).toContain('Abrir el bug');
  });
});

describe('ticketera: mails', () => {
  const d = {
    codigo: 'TK-3',
    titulo: 'Arreglar <login>',
    proyecto: 'Vialto',
    enlace: 'https://tracker.capasso.tech/tareas/x',
    tipo: 'desarrollo' as const,
  };

  it('escapa el título y lleva el enlace', () => {
    const html = correoDeAsignacion({
      ...d,
      quien: 'Ana',
      estado: 'Por hacer',
      prioridad: 'Alta',
      vence: '31/12/2026',
    });
    expect(html).toContain('TK-3 · Arreglar &lt;login&gt;');
    expect(html).toContain('Ana te asignó esta tarea.');
    expect(html).toContain('31/12/2026');
    expect(html).toContain('https://tracker.capasso.tech/tareas/x');
  });

  it('mención en un comentario', () => {
    const html = correoDeComentario({
      ...d,
      quien: 'Ana',
      texto: '@Juan mirá esto',
      mencion: true,
    });
    expect(html).toContain('Ana te mencionó en un comentario de esta tarea');
    expect(html).toContain('@Juan mirá esto');
  });

  it('comentario y cambio de estado', () => {
    expect(
      correoDeComentario({ ...d, quien: 'Ana', texto: 'Listo <b>' }),
    ).toContain('Listo &lt;b&gt;');
    expect(
      correoDeCambioDeEstado({
        ...d,
        quien: 'Ana',
        antes: 'En curso',
        ahora: 'Hecho',
      }),
    ).toContain('de En curso a Hecho');
  });

  it('pasa el comentario a texto plano', () => {
    expect(textoPlano('<p>Hola</p><p>a &amp; b</p>')).toBe('Hola\na & b');
    expect(textoPlano('<p>' + 'x'.repeat(700) + '</p>', 10)).toHaveLength(10);
  });
});

describe('menciones en comentarios', () => {
  // Mismo saneado que usan los comentarios.
  const sanear = (html: string) => sanearHtml(html);

  it('conserva la mención con el nombre de la base', () => {
    const { html, marca, menciones } = separarMenciones(
      '<p>Hola <span data-type="mention" data-id="abc-1" data-label="Viejo">@Viejo</span>, mirá esto</p>',
    );
    const final = ponerMenciones(
      sanear(html),
      marca,
      menciones,
      new Map([['abc-1', 'Ana <Pérez>']]),
    );
    expect(final).toBe(
      '<p>Hola <span data-type="mention" data-id="abc-1">@Ana &lt;Pérez&gt;</span>, mirá esto</p>',
    );
    expect(menciones).toEqual([{ id: 'abc-1', label: 'Viejo' }]);
  });

  it('si la persona no existe deja el texto y descarta ids raros', () => {
    const { html, marca, menciones } = separarMenciones(
      '<p><span data-type="mention" data-id="x9" data-label="Juan">@Juan</span> <span data-type="mention" data-id="a b" onclick="x">@Mal</span><script>alert(1)</script></p>',
    );
    const final = ponerMenciones(sanear(html), marca, menciones, new Map());
    expect(final).toBe('<p>@Juan @Mal</p>');
  });
});

describe('ticketera: columnas y sprints', () => {
  it('valida nombres', () => {
    expect(nombreValido('  En   QA ', 40)).toBe('En QA');
    expect(nombreValido('', 40)).toBeNull();
    expect(nombreValido('x'.repeat(41), 40)).toBeNull();
    expect(nombreValido(3, 40)).toBeNull();
  });

  it('categorías y estados', () => {
    expect(esCategoria('hecho')).toBe(true);
    expect(esCategoria('en_revision')).toBe(false);
    expect(categoriaDeEstado('en_revision')).toBe('en_curso');
    expect(categoriaDeEstado('por_hacer')).toBe('por_hacer');
    expect(COLUMNAS_POR_DEFECTO.map((c) => c.nombre)).toEqual([
      'Por hacer',
      'En curso',
      'En revisión',
      'Hecho',
    ]);
  });

  it('nombre y fechas del sprint', () => {
    expect(nombreDeSprint('VTO', 3)).toBe('VTO Sprint 3');
    expect(nombreDeSprint(null, 1)).toBe('Sprint 1');
    expect(sumarDias('2026-12-21', 14)).toBe('2027-01-04');
    expect(fechasDeSprint('2026-12-21', '2026-12-20')).not.toBeNull();
    expect(fechasDeSprint('2026-12-21', '2026-12-21')).toBeNull();
    expect(fechasDeSprint(null, '2026-12-01')).toBeNull();
  });
});

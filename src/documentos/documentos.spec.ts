import { correoDeDocumentoCompartido } from './documento-compartido.template';
import {
  contenidoValido,
  correoValido,
  esImagenDeDocumento,
  nuevoTokenPublico,
  sanearHtml,
  tipoDeImagen,
  tituloValido,
  tokenPublicoValido,
} from './documentos';

describe('títulos', () => {
  it('valida el título', () => {
    expect(tituloValido('  Plan   de pruebas ')).toBe('Plan de pruebas');
    expect(tituloValido('   ')).toBeNull();
    expect(tituloValido('x'.repeat(201))).toBeNull();
    expect(tituloValido(3)).toBeNull();
  });
});

describe('sanearHtml', () => {
  it('saca scripts, eventos, estilos e imágenes', () => {
    const html = sanearHtml(
      '<p onclick="x()" style="color:red">Hola<script>alert(1)</script><img src="x" onerror="y()"></p>',
    );
    expect(html).toBe('<p>Hola</p>');
  });

  it('deja lo que produce el editor', () => {
    const html =
      '<h2>Alcance</h2><ul><li><p>Uno</p></li></ul><table><tbody><tr><td colspan="2"><p>a</p></td></tr></tbody></table>';
    expect(sanearHtml(html)).toBe(html);
  });

  it('abre los links afuera y no acepta javascript:', () => {
    expect(sanearHtml('<a href="https://capasso.tech">x</a>')).toBe(
      '<a href="https://capasso.tech" target="_blank" rel="noopener noreferrer nofollow">x</a>',
    );
    expect(sanearHtml('<a href="javascript:alert(1)">x</a>')).not.toContain(
      'javascript',
    );
  });

  it('mantiene las listas de tareas con casillas desactivadas', () => {
    const html = sanearHtml(
      '<ul data-type="taskList"><li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked="checked"></label><div><p>Probar login</p></div></li></ul>',
    );
    expect(html).toContain('data-checked="true"');
    expect(html).toContain(
      '<input type="checkbox" disabled="disabled" checked="checked" />',
    );
  });
});

describe('contenidoValido', () => {
  it('rechaza lo que no es texto y lo demasiado largo', () => {
    expect(contenidoValido(5)).toEqual({
      error: 'El contenido tiene que ser texto.',
    });
    expect(
      'error' in contenidoValido('<p>' + 'a'.repeat(1024 * 1024 + 10) + '</p>'),
    ).toBe(true);
  });

  it('un documento vacío es válido', () => {
    expect(contenidoValido(undefined)).toEqual({ html: '' });
  });
});

describe('enlace público', () => {
  it('genera tokens de 32 caracteres, distintos cada vez', () => {
    const a = nuevoTokenPublico();
    const b = nuevoTokenPublico();
    expect(tokenPublicoValido(a)).toBe(true);
    expect(a).not.toBe(b);
  });

  it('rechaza tokens con otra forma antes de ir a la base', () => {
    expect(tokenPublicoValido('corto')).toBe(false);
    expect(tokenPublicoValido('x'.repeat(31) + '/')).toBe(false);
    expect(tokenPublicoValido(undefined)).toBe(false);
  });
});

describe('imágenes', () => {
  const uuid = '3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69';
  const propia = `https://firebasestorage.googleapis.com/v0/b/demo.appspot.com/o/documentos%2Fimagenes%2F${uuid}.png?alt=media&token=${uuid}`;

  it('deja las imágenes subidas desde el editor', () => {
    const html = sanearHtml(`<p>Antes</p><img src="${propia}" alt="Pantalla">`);
    expect(html).toContain('<img src=');
    expect(html).toContain('alt="Pantalla"');
  });

  it('saca imágenes de otros sitios, data: y con eventos', () => {
    expect(sanearHtml('<img src="https://otro.com/pixel.png">')).toBe('');
    expect(sanearHtml('<img src="data:image/png;base64,AAAA">')).toBe('');
    const html = sanearHtml(`<img src="${propia}" onerror="alert(1)">`);
    expect(html).not.toContain('onerror');
    expect(
      esImagenDeDocumento(propia.replace('documentos%2Fimagenes', 'otra')),
    ).toBe(false);
  });

  it('reconoce la imagen por sus bytes, no por el nombre', () => {
    expect(
      tipoDeImagen(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]),
      ),
    ).toEqual({ mime: 'image/png', extension: 'png' });
    expect(tipoDeImagen(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))?.extension).toBe(
      'jpg',
    );
    expect(tipoDeImagen(Buffer.from('<svg onload="x"></svg>'))).toBeNull();
  });
});

describe('compartir por correo', () => {
  it('normaliza y valida correos', () => {
    expect(correoValido('  Ana.Perez@Empresa.com ')).toBe(
      'ana.perez@empresa.com',
    );
    expect(correoValido('ana@empresa')).toBeNull();
    expect(correoValido('ana perez@empresa.com')).toBeNull();
    expect(correoValido('<x>@empresa.com')).toBeNull();
    expect(correoValido(42)).toBeNull();
  });

  it('el mail escapa título y mensaje, y solo ofrece editar a quien puede', () => {
    const base = {
      quien: 'Ana',
      titulo: '<b>Plan</b>',
      mensaje: '<script>x</script>',
      enlacePublico: 'https://tracker.capasso.tech/d/abc',
    };
    const html = correoDeDocumentoCompartido(base);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;b&gt;Plan&lt;/b&gt;');
    expect(html).not.toContain('Editar en el tracker');
    expect(
      correoDeDocumentoCompartido({
        ...base,
        enlaceTracker: 'https://tracker.capasso.tech/documentos/1',
      }),
    ).toContain('Editar en el tracker');
  });
});

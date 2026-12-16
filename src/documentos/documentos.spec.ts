import {
  categoriaValida,
  contentDisposition,
  contenidoValido,
  nombreDeArchivo,
  sanearHtml,
  tipoDeDocumento,
  tituloDesdeArchivo,
  tituloValido,
} from './documentos';

const OLE = Buffer.from([
  0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0,
]);
const ZIP_WORD = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from('....word/document.xml'),
]);
const ZIP_OTRO = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from('....xl/workbook.xml'),
]);

describe('tipoDeDocumento', () => {
  it('reconoce un PDF por sus bytes, se llame como se llame', () => {
    expect(
      tipoDeDocumento(Buffer.from('%PDF-1.7\n...'), 'algo.bin')?.extension,
    ).toBe('pdf');
  });

  it('acepta un .docx solo si es un zip con contenido de Word', () => {
    expect(tipoDeDocumento(ZIP_WORD, 'Especificación.docx')?.extension).toBe(
      'docx',
    );
    expect(tipoDeDocumento(ZIP_OTRO, 'planilla.docx')).toBeNull();
    expect(tipoDeDocumento(ZIP_WORD, 'archivo.zip')).toBeNull();
  });

  it('acepta un .doc viejo', () => {
    expect(tipoDeDocumento(OLE, 'casos.DOC')?.extension).toBe('doc');
    expect(tipoDeDocumento(OLE, 'planilla.xls')).toBeNull();
  });

  it('rechaza imágenes y archivos vacíos', () => {
    expect(
      tipoDeDocumento(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]),
        'captura.png',
      ),
    ).toBeNull();
    expect(tipoDeDocumento(Buffer.from(''), 'vacio.pdf')).toBeNull();
  });
});

describe('nombres y títulos', () => {
  it('pasa el nombre de multer (latin1) a utf8 y saca barras', () => {
    const latin1 = Buffer.from('Análisis/QA.pdf', 'utf8').toString('latin1');
    expect(nombreDeArchivo(latin1)).toBe('AnálisisQA.pdf');
  });

  it('arma el título desde el archivo', () => {
    expect(tituloDesdeArchivo('Casos de prueba v2.docx')).toBe(
      'Casos de prueba v2',
    );
  });

  it('valida el título', () => {
    expect(tituloValido('  Plan   de pruebas ')).toBe('Plan de pruebas');
    expect(tituloValido('   ')).toBeNull();
    expect(tituloValido('x'.repeat(201))).toBeNull();
    expect(tituloValido(3)).toBeNull();
  });

  it('valida la categoría, con general por defecto', () => {
    expect(categoriaValida(undefined)).toBe('general');
    expect(categoriaValida('qa')).toBe('qa');
    expect(categoriaValida('ventas')).toBeNull();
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

describe('contentDisposition', () => {
  it('manda el nombre con acentos y una versión ascii', () => {
    expect(contentDisposition('Análisis "v2".pdf', 'inline')).toBe(
      'inline; filename="An_lisis v2.pdf"; filename*=UTF-8\'\'An%C3%A1lisis%20%22v2%22.pdf',
    );
  });
});

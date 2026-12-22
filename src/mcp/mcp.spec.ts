import { createHash } from 'crypto';
import {
  htmlATexto,
  markdownAHtml,
  nombreDeApp,
  normalizar,
  pkceValido,
  redireccionValida,
  destinoDe,
  Limitador,
  referenciaDeTarea,
  urlDeVuelta,
} from './mcp';
import { sanearHtml } from '../documentos/documentos';

describe('MCP: OAuth', () => {
  it('valida PKCE S256', () => {
    const verificador = 'a'.repeat(43) + '-._~XYZ';
    const desafio = createHash('sha256')
      .update(verificador)
      .digest('base64url');
    expect(pkceValido(verificador, desafio)).toBe(true);
    expect(pkceValido(verificador + 'x', desafio)).toBe(false);
    expect(pkceValido('corto', desafio)).toBe(false);
    expect(pkceValido(undefined, desafio)).toBe(false);
  });

  it('acepta https y http local como redirección', () => {
    expect(
      redireccionValida('https://claude.ai/api/mcp/auth_callback'),
    ).toBeTruthy();
    expect(redireccionValida('http://localhost:54321/callback')).toBeTruthy();
    expect(redireccionValida('http://127.0.0.1:8080/cb')).toBeTruthy();
    expect(redireccionValida('http://evil.com/cb')).toBeNull();
    expect(redireccionValida('https://evil.com/cb')).toBeNull();
    expect(redireccionValida('https://claude.ai.evil.com/cb')).toBeNull();
    expect(
      redireccionValida('https://claude.com/api/mcp/auth_callback'),
    ).toBeTruthy();
    expect(redireccionValida('https://x.com/cb#frag')).toBeNull();
    expect(redireccionValida('javascript:alert(1)')).toBeNull();
    expect(redireccionValida(42)).toBeNull();
  });

  it('arma la URL de vuelta conservando la query', () => {
    expect(
      urlDeVuelta('https://a.com/cb?x=1', { code: 'c', state: 's', no: null }),
    ).toBe('https://a.com/cb?x=1&code=c&state=s');
  });

  it('dice a quién vuelve el permiso', () => {
    expect(destinoDe('http://localhost:1/cb')).toBe(
      'Claude Code en tu computadora',
    );
    expect(destinoDe('https://claude.ai/api/mcp/auth_callback')).toBe(
      'claude.ai',
    );
  });

  it('limita pedidos por ventana', () => {
    const l = new Limitador(2, 1000);
    expect(l.permitir('a', 0)).toBe(true);
    expect(l.permitir('a', 10)).toBe(true);
    expect(l.permitir('a', 500)).toBe(1);
    expect(l.permitir('b', 500)).toBe(true);
    expect(l.permitir('a', 1000)).toBe(true);
  });

  it('nombre de la app', () => {
    expect(nombreDeApp('  Claude   Code ')).toBe('Claude Code');
    expect(nombreDeApp(undefined)).toBe('Claude');
  });
});

describe('MCP: tareas', () => {
  it('entiende código, link o id', () => {
    expect(referenciaDeTarea('gym-12')).toEqual({ codigo: 'GYM-12' });
    expect(referenciaDeTarea('mirá VTO-007 por favor')).toEqual({
      codigo: 'VTO-7',
    });
    expect(
      referenciaDeTarea(
        'https://tracker.capasso.tech/tareas/3f2b1c4d-1a2b-4c3d-8e9f-0a1b2c3d4e5f',
      ),
    ).toEqual({ id: '3f2b1c4d-1a2b-4c3d-8e9f-0a1b2c3d4e5f' });
    expect(referenciaDeTarea('nada')).toBeNull();
    expect(referenciaDeTarea('GYM-0')).toBeNull();
  });

  it('normaliza nombres', () => {
    expect(normalizar('  José  PÉREZ ')).toBe('jose perez');
  });

  it('pasa markdown a HTML que sobrevive al saneado', () => {
    const md = [
      '# Objetivo',
      'Hacer **login** con `token` y [doc](https://x.com/a?b=1&c=2).',
      '',
      '- uno',
      '- dos',
      '1. primero',
      '- [x] hecho',
      '- [ ] falta',
      '```',
      'const a = <b>;',
      '```',
      '<script>alert(1)</script>',
    ].join('\n');
    const html = sanearHtml(markdownAHtml(md));
    expect(html).toContain('<h2>Objetivo</h2>');
    expect(html).toContain('<strong>login</strong>');
    expect(html).toContain('<code>token</code>');
    expect(html).toContain('href="https://x.com/a?b=1&amp;c=2"');
    expect(html).toContain('<ul><li><p>uno</p></li><li><p>dos</p></li></ul>');
    expect(html).toContain('<ol><li><p>primero</p></li></ol>');
    expect(html).toContain('data-checked="true"');
    expect(html).toContain('const a = &lt;b&gt;;');
    expect(html).not.toContain('<script>');
    expect(markdownAHtml('')).toBe('');
    expect(markdownAHtml(undefined)).toBe('');
  });

  it('pasa HTML a texto corto', () => {
    const html =
      '<h2>Título</h2><p>Hola <strong>mundo</strong> &amp; <a href="https://x.com">link</a></p>' +
      '<ul><li><p>uno</p></li><li><p>dos</p></li></ul><p><img src="a.png"></p><pre><code>x &lt; y</code></pre>';
    const texto = htmlATexto(html);
    expect(texto).toContain('# Título');
    expect(texto).toContain('Hola mundo & link (https://x.com)');
    expect(texto).toContain('- uno\n- dos');
    expect(texto).toContain('[imagen]');
    expect(texto).toContain('x < y');
    expect(htmlATexto('<p>rama <code>feat/A-1</code></p>')).toBe(
      'rama `feat/A-1`',
    );
    expect(htmlATexto('<p>' + 'a'.repeat(50) + '</p>', 10)).toHaveLength(10);
    expect(htmlATexto(null)).toBe('');
  });

  it('ida y vuelta conserva el contenido', () => {
    const md = 'Párrafo uno.\n\n- a\n- b';
    expect(htmlATexto(sanearHtml(markdownAHtml(md)))).toBe(
      'Párrafo uno.\n\n- a\n- b',
    );
  });
});

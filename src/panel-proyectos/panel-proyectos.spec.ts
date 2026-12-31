import { ConfigService } from '@nestjs/config';
import { enlaceSeguro, normalizarResumen, urlResumen } from './panel-proyectos';
import { PanelProyectosService } from './panel-proyectos.service';

const resumen = {
  contrato: '1',
  proyecto: { id: 'faktia', nombre: 'Faktia' },
  generadoEn: '2026-12-31T12:00:00Z',
  estado: {
    nivel: 'ok',
    detalle: null,
    chequeos: [
      { id: 'base', nombre: 'Base de datos', nivel: 'ok', latenciaMs: 12 },
    ],
  },
  version: {
    commit: '3b45b5e',
    rama: 'main',
    desplegadoEn: '2026-12-28T19:40:00Z',
  },
  metricas: [
    {
      id: 'tenants_activos',
      nombre: 'Empresas activas',
      valor: 7,
      unidad: 'empresas',
      grupo: 'uso',
    },
    { id: 'roto', nombre: 'Sin valor', valor: 'siete' },
  ],
  enlaces: { admin: 'https://app.faktia.com.ar/admin' },
  algoNuevo: { que: 'el tracker no conoce' },
};

describe('normalizarResumen', () => {
  it('se queda con lo del contrato y descarta lo que no tiene forma', () => {
    const r = normalizarResumen(resumen);
    expect(r?.estado.nivel).toBe('ok');
    expect(r?.metricas.map((m) => m.id)).toEqual(['tenants_activos']);
    expect(r?.version.commit).toBe('3b45b5e');
    expect(r?.enlaceAdmin).toBe('https://app.faktia.com.ar/admin');
    expect(r).not.toHaveProperty('algoNuevo');
  });

  it('un nivel desconocido cuenta como aviso', () => {
    expect(
      normalizarResumen({ ...resumen, estado: { nivel: 'raro' } })?.estado
        .nivel,
    ).toBe('aviso');
  });

  it('no es un resumen si falta el estado', () => {
    expect(normalizarResumen({ hola: 1 })).toBeNull();
    expect(normalizarResumen('texto')).toBeNull();
  });

  it('el botón Abrir solo lleva a https', () => {
    expect(enlaceSeguro('javascript:alert(1)')).toBeNull();
    expect(enlaceSeguro('http://app.faktia.com.ar')).toBeNull();
    expect(enlaceSeguro('https://user:pass@x.com')).toBeNull();
    expect(enlaceSeguro('https://admin.vialto.uno')).toBe(
      'https://admin.vialto.uno/',
    );
  });

  it('arma la URL del resumen desde la base de la API', () => {
    expect(urlResumen('https://api.x.com/api/')).toBe(
      'https://api.x.com/api/admin/resumen',
    );
    expect(urlResumen('http://api.x.com/api')).toBeNull();
    expect(urlResumen('http://localhost:3000/api')).toBe(
      'http://localhost:3000/api/admin/resumen',
    );
    expect(urlResumen('')).toBeNull();
  });
});

describe('PanelProyectosService', () => {
  const env: Record<string, string> = {
    PANEL_FAKTIA_URL: 'https://faktia.test/api',
    PANEL_FAKTIA_CLAVE: 'clave-faktia',
  };
  const config = { get: (k: string) => env[k] } as unknown as ConfigService;
  const fetchOriginal = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock;
  });
  afterEach(() => {
    global.fetch = fetchOriginal;
  });

  const ok = () => ({
    ok: true,
    status: 200,
    text: () => Promise.resolve(JSON.stringify(resumen)),
  });

  it('pide con la clave, guarda 15 minutos y Actualizar fuerza el pedido', async () => {
    fetchMock.mockResolvedValue(ok());
    const s = new PanelProyectosService(config);
    const r = await s.listar(false);
    const faktia = r.proyectos.find((p) => p.id === 'faktia');
    expect(faktia?.estado).toBe('ok');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://faktia.test/api/admin/resumen',
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        headers: expect.objectContaining({
          Authorization: 'Bearer clave-faktia',
        }),
      }),
    );
    await s.listar(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await s.listar(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('un proyecto sin variables queda sin configurar y no se pide', async () => {
    const s = new PanelProyectosService(config);
    fetchMock.mockResolvedValue(ok());
    const vialto = (await s.listar(false)).proyectos.find(
      (p) => p.id === 'vialto',
    );
    expect(vialto?.estado).toBe('sin_configurar');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('si deja de responder, muestra lo último que llegó con el motivo', async () => {
    const s = new PanelProyectosService(config);
    fetchMock.mockResolvedValueOnce(ok());
    await s.listar(false);
    fetchMock.mockRejectedValueOnce(
      Object.assign(new Error('timeout'), { name: 'TimeoutError' }),
    );
    const faktia = (await s.listar(true)).proyectos.find(
      (p) => p.id === 'faktia',
    );
    expect(faktia?.estado).toBe('sin_respuesta');
    expect(faktia?.resumen?.metricas[0].valor).toBe(7);
    expect(faktia?.error).toMatch(/10 segundos/);
  });

  it('una clave rechazada se explica', async () => {
    const s = new PanelProyectosService(config);
    fetchMock.mockResolvedValue({
      ok: false,
      status: 401,
      text: () => Promise.resolve(''),
    });
    const faktia = (await s.listar(false)).proyectos.find(
      (p) => p.id === 'faktia',
    );
    expect(faktia?.error).toBe('El proyecto rechazó la clave del panel');
    expect(faktia?.resumen).toBeNull();
  });
});

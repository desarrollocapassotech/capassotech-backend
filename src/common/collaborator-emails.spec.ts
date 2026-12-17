import {
  enviarAUnoPorUno,
  mailsDeColaborador,
  mailsDeColaboradores,
  mailsPorColaborador,
  sinRepetir,
} from './collaborator-emails';
import type { SendEmailOptions } from './resend.service';

describe('mails de colaboradores', () => {
  it('manda a los dos mails, primero el de empresa', () => {
    expect(
      mailsDeColaborador({
        workEmail: 'ana@capassotech.com',
        personalEmail: 'ana@gmail.com',
      }),
    ).toEqual(['ana@capassotech.com', 'ana@gmail.com']);
  });

  it('al personal solo si el de empresa es de capassotech.com', () => {
    expect(
      mailsDeColaborador({
        workEmail: 'ana@cliente.com',
        personalEmail: 'ana@gmail.com',
      }),
    ).toEqual(['ana@cliente.com']);
    expect(
      mailsDeColaborador({
        workEmail: 'ana@capasso.tech',
        personalEmail: 'ana@gmail.com',
      }),
    ).toEqual(['ana@capasso.tech']);
    expect(
      mailsDeColaborador({
        workEmail: 'ana@otrocapassotech.com',
        personalEmail: 'ana@gmail.com',
      }),
    ).toEqual(['ana@otrocapassotech.com']);
  });

  it('si falta uno, usa el que esté', () => {
    expect(
      mailsDeColaborador({ workEmail: null, personalEmail: 'ana@gmail.com' }),
    ).toEqual(['ana@gmail.com']);
    expect(
      mailsDeColaborador({
        workEmail: 'ana@capassotech.com',
        personalEmail: '',
      }),
    ).toEqual(['ana@capassotech.com']);
    expect(mailsDeColaborador({})).toEqual([]);
  });

  it('no repite si son el mismo mail con otras mayúsculas o espacios', () => {
    expect(
      mailsDeColaborador({
        workEmail: 'Ana@CapassoTech.com',
        personalEmail: ' ana@capassotech.com ',
      }),
    ).toEqual(['Ana@CapassoTech.com']);
  });

  it('junta los de varios colaboradores sin repetir y saca los inválidos', () => {
    expect(
      mailsDeColaboradores([
        { workEmail: 'ana@capassotech.com', personalEmail: 'ana@gmail.com' },
        { workEmail: 'ANA@gmail.com', personalEmail: 'no-es-un-mail' },
      ]),
    ).toEqual(['ana@capassotech.com', 'ana@gmail.com']);
  });

  it('sinRepetir respeta el orden', () => {
    expect(
      sinRepetir(['b@x.com', 'a@x.com', 'B@x.com', undefined, null]),
    ).toEqual(['b@x.com', 'a@x.com']);
  });
});

describe('avisos uno por persona', () => {
  it('arma un grupo por colaborador, sin repetir mails entre grupos', () => {
    expect(
      mailsPorColaborador([
        { workEmail: 'ana@capassotech.com', personalEmail: 'ana@gmail.com' },
        { workEmail: null, personalEmail: null },
        { workEmail: 'ANA@capassotech.com', personalEmail: 'beto@gmail.com' },
      ]),
    ).toEqual([['ana@capassotech.com', 'ana@gmail.com'], ['beto@gmail.com']]);
  });

  it('manda un email por grupo y sigue aunque uno falle', async () => {
    const resend = {
      send: jest
        .fn<Promise<boolean>, [SendEmailOptions]>()
        .mockRejectedValueOnce(new Error('caído'))
        .mockResolvedValueOnce(true),
    };
    const salio = await enviarAUnoPorUno(
      resend,
      [['a@x.com', 'a@y.com'], ['b@x.com']],
      { subject: 'Hola', html: '<p>hola</p>' },
    );
    expect(salio).toBe(true);
    expect(resend.send.mock.calls.map(([o]) => o.to)).toEqual([
      ['a@x.com', 'a@y.com'],
      ['b@x.com'],
    ]);
  });

  it('si no sale ninguno devuelve false', async () => {
    const resend = { send: jest.fn().mockResolvedValue(false) };
    expect(
      await enviarAUnoPorUno(resend, [['a@x.com']], {
        subject: 'Hola',
        html: '',
      }),
    ).toBe(false);
  });
});

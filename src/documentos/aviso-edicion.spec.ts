import { avisosDeEdicion } from './aviso-edicion';

const editor = { uid: 'u-editor', email: 'editor@capassotech.com' };

describe('aviso de edición de un documento', () => {
  it('avisa al creador y a los compartidos, uno por persona', () => {
    expect(
      avisosDeEdicion({
        editor,
        hayEnlacePublico: true,
        interesados: [
          {
            uid: 'u-creador',
            mails: ['ana@capassotech.com', 'ana@gmail.com'],
            puedeEditar: true,
          },
          { uid: 'u-juli', mails: ['juli@capassotech.com'], puedeEditar: true },
          { uid: null, mails: ['cliente@empresa.com'], puedeEditar: false },
        ],
      }),
    ).toEqual([
      { to: ['ana@capassotech.com', 'ana@gmail.com'], puedeEditar: true },
      { to: ['juli@capassotech.com'], puedeEditar: true },
      { to: ['cliente@empresa.com'], puedeEditar: false },
    ]);
  });

  it('no le avisa a quien editó, ni por uid ni por mail', () => {
    expect(
      avisosDeEdicion({
        editor,
        hayEnlacePublico: true,
        interesados: [
          { uid: 'u-editor', mails: ['editor@gmail.com'], puedeEditar: true },
          {
            uid: null,
            mails: ['EDITOR@capassotech.com'],
            puedeEditar: false,
          },
        ],
      }),
    ).toEqual([]);
  });

  it('si el creador también está compartido, le llega una sola vez', () => {
    const avisos = avisosDeEdicion({
      editor,
      hayEnlacePublico: true,
      interesados: [
        { uid: 'u-ana', mails: ['ana@capassotech.com'], puedeEditar: true },
        { uid: 'u-ana', mails: ['ana@capassotech.com'], puedeEditar: true },
      ],
    });
    expect(avisos).toHaveLength(1);
  });

  it('sin enlace público no avisa a quien solo lo puede ver', () => {
    expect(
      avisosDeEdicion({
        editor,
        hayEnlacePublico: false,
        interesados: [
          { uid: null, mails: ['cliente@empresa.com'], puedeEditar: false },
          { uid: 'u-ana', mails: ['ana@capassotech.com'], puedeEditar: true },
        ],
      }),
    ).toEqual([{ to: ['ana@capassotech.com'], puedeEditar: true }]);
  });
});

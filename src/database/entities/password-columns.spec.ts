import { getMetadataArgsStorage } from 'typeorm';
import { ClientEntity } from './client.entity';
import { CollaboratorEntity } from './collaborator.entity';

// Las contraseñas viven solo en Firebase. Antes se guardaba una copia en texto plano en la
// base; no volver a agregar esa columna.
describe('contraseñas', () => {
  it.each([
    ['clients', ClientEntity],
    ['collaborators', CollaboratorEntity],
  ])('%s no tiene columna de contraseña', (_name, entity) => {
    const column = getMetadataArgsStorage().columns.find(
      (c) => c.target === entity && /password/i.test(c.propertyName),
    );
    expect(column).toBeUndefined();
  });
});

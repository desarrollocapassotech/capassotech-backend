import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { AppService } from './app.service';

describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [AppService],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  // La raíz responde el estado del servicio.
  describe('root', () => {
    it('responde que el servicio está ok', () => {
      expect(appController.getStatus()).toEqual({ status: 'ok' });
    });
  });
});

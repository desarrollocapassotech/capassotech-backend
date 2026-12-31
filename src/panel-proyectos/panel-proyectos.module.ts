import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PanelProyectosController } from './panel-proyectos.controller';
import { PanelProyectosService } from './panel-proyectos.service';

@Module({
  imports: [AuthModule],
  controllers: [PanelProyectosController],
  providers: [PanelProyectosService],
})
export class PanelProyectosModule {}

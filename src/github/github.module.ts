import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  ProjectEntity,
  ProjectTicketEntity,
  TicketGithubEventEntity,
} from '../database/entities';
import { GithubController } from './github.controller';
import { GithubService } from './github.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProjectEntity,
      ProjectTicketEntity,
      TicketGithubEventEntity,
    ]),
  ],
  controllers: [GithubController],
  providers: [GithubService],
  exports: [GithubService],
})
export class GithubModule {}

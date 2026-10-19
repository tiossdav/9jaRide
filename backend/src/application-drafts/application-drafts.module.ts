import { Module } from '@nestjs/common';
import { ApplicationDraftsController } from './application-drafts.controller';
import { ApplicationDraftsService } from './application-drafts.service';

@Module({ controllers: [ApplicationDraftsController], providers: [ApplicationDraftsService], exports: [ApplicationDraftsService] })
export class ApplicationDraftsModule {}

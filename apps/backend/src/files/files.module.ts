import { Module } from '@nestjs/common';
import { FilesController } from './files.controller.js';
import { KnowledgeCoreModule } from '../knowledge/knowledge.module.js';
import { FilesService } from './files.service.js';

@Module({ imports: [KnowledgeCoreModule], controllers: [FilesController], providers: [FilesService], exports: [FilesService] })
export class FilesModule {}

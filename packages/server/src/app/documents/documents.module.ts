import { Module } from "@nestjs/common";
import { DocumentsController } from "./api/documents.controller.js";
import { DocumentsService } from "./documents.service.js";

/** Documents with inline questions. The repository comes from the global `CoreModule`. */
@Module({
	controllers: [DocumentsController],
	providers: [DocumentsService],
	exports: [DocumentsService],
})
export class DocumentsModule {}

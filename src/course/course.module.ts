import { Module } from '@nestjs/common';
import { CourseController } from './course.controller';
import { CourseService } from './course.service';
import { CongestionModule } from '../congestion/congestion.module';
import { RelatedModule } from '../related/related.module';
import { PetModule } from '../pet/pet.module';
import { CampingModule } from '../camping/camping.module';

@Module({
  imports: [CongestionModule, RelatedModule, PetModule, CampingModule],
  controllers: [CourseController],
  providers: [CourseService],
  exports: [CourseService],
})
export class CourseModule {}

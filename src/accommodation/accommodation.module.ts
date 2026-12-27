import { Module } from '@nestjs/common';
import { AccommodationController } from './accommodation.controller';
import { AccommodationService } from './accommodation.service';
import { CampingModule } from '../camping/camping.module';
import { PetModule } from '../pet/pet.module';

@Module({
  imports: [CampingModule, PetModule],
  controllers: [AccommodationController],
  providers: [AccommodationService],
  exports: [AccommodationService],
})
export class AccommodationModule {}

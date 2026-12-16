import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { json } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { config } from './config';
import { AllErrorsFilter, validationException } from './common/errors';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn', 'log'] });
  app.setGlobalPrefix('api');
  // ذخیرهٔ درس (به‌ویژه دادهٔ دفترچهٔ ۲۶جلسه‌ای، حدود ۱ مگابایت) بیش از ۱۰۰ کیلوبایت پیش‌فرض است؛ بقیهٔ مسیرها همان سقف کوچک را دارند
  // (پوشش بی‌نام لازم است: Nest اگر لایه‌ای به نام jsonParser ببیند، پارسر سراسری خودش را نمی‌گذارد)
  const bigJson = json({ limit: '4mb' });
  for (const p of ['/api/admin/lessons', '/api/partner/setup']) app.use(p, (req: any, res: any, next: any) => bigJson(req, res, next));
  app.use(helmet());
  app.use(cookieParser());
  app.set('trust proxy', 1);
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true,
    transform: true,
    exceptionFactory: validationException,
  }));
  app.useGlobalFilters(new AllErrorsFilter());
  app.enableShutdownHooks();
  await app.listen(config.port);
  // برای عیب‌یابی نصب: چند شمارهٔ مدیر ستاد از .env خوانده شد (خود شماره‌ها چاپ نمی‌شود)
  const raw = (process.env.BOOTSTRAP_ADMIN_MOBILES ?? '').split(/[,،\s]+/).filter(Boolean).length;
  console.log(`[bootstrap] مدیران ستاد از .env: ${config.bootstrapAdmins.length} شمارهٔ درست${raw > config.bootstrapAdmins.length ? `، ${raw - config.bootstrapAdmins.length} شمارهٔ نادرست نادیده گرفته شد` : ''}`);
  new Logger('Bootstrap').log(`API روی پورت ${config.port}`);
}
bootstrap();

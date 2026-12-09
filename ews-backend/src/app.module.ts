import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { MasterModule } from './master/master.module';
import { StudentsModule } from './students/students.module';
import { PredictionModule } from './prediction/prediction.module';
import { CasesModule } from './cases/cases.module';
import { HomeVisitModule } from './home-visit/home-visit.module';
import { ReferralModule } from './referral/referral.module';
import { InterventionModule } from './intervention/intervention.module';
import { ReviewModule } from './review/review.module';
import { MonitoringModule } from './monitoring/monitoring.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { ReportsModule } from './reports/reports.module';
import { UploadsModule } from './uploads/uploads.module';
import {
  AppThrottlerGuard,
  buildTrustedProxySet,
  extractClientIp,
} from './common/app-throttler.guard';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    // SECURITY: rate limiting global (mitigasi brute-force & DoS ringan).
    // - `default`: dilacak per userId (jika login) atau per IP client asli.
    // - `loginAccount`: khusus POST /auth/login, dilacak per kombinasi (IP + email)
    //   agar proteksi brute-force tetap ketat meski 100+ user berada di 1 WiFi/NAT.
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const trustedProxies = buildTrustedProxySet(
          config.get<string>('TRUSTED_PROXY_IPS'),
        );
        return [
          {
            name: 'default',
            ttl: 60_000, // 1 menit
            limit: Number(config.get<string>('THROTTLE_LIMIT') ?? 120),
          },
          {
            name: 'loginAccount',
            ttl: 60_000, // 1 menit
            limit: Number(config.get<string>('THROTTLE_LOGIN_LIMIT') ?? 5),
            skipIf: (ctx) => {
              const req = ctx.switchToHttp().getRequest();
              const path = String(req?.originalUrl || req?.url || '').split('?')[0];
              return req?.method !== 'POST' || !path.endsWith('/auth/login');
            },
            getTracker: (req) => {
              const ip = extractClientIp(req, trustedProxies);
              const email =
                typeof req?.body?.email === 'string'
                  ? req.body.email.trim().toLowerCase()
                  : 'noemail';
              return `login:${ip}:${email || 'noemail'}`;
            },
          },
        ];
      },
    }),
    PrismaModule,
    AuthModule,
    UsersModule,
    MasterModule,
    StudentsModule,
    PredictionModule,
    CasesModule,
    HomeVisitModule,
    ReferralModule,
    InterventionModule,
    ReviewModule,
    MonitoringModule,
    DashboardModule,
    ReportsModule,
    UploadsModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],
})
export class AppModule {}

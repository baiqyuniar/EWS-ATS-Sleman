// import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
// import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
// import { Throttle } from '@nestjs/throttler';
// import { AuthService } from './auth.service';
// import { CaptchaService } from './captcha.service';
// import { LoginDto, ChangePasswordDto } from './dto/login.dto';
// import { JwtAuthGuard } from './jwt-auth.guard';
// import { CurrentUser, CurrentUserPayload } from './current-user.decorator';

// @ApiTags('auth')
// @Controller('auth')
// export class AuthController {
//   constructor(
//     private authService: AuthService,
//     private captchaService: CaptchaService,
//   ) {}

//   // Soal captcha baru untuk ditampilkan di halaman login (lihat CaptchaService).
//   // Sengaja tidak pakai JwtAuthGuard — endpoint ini dipanggil SEBELUM login.
//   @Throttle({ default: { limit: 20, ttl: 60_000 } })
//   @Get('captcha')
//   getCaptcha() {
//     return this.captchaService.generate();
//   }

//   // SECURITY: mitigasi brute-force — maksimal 5 percobaan login per menit per IP,
//   // jauh lebih ketat daripada limit umum (lihat THROTTLE_LOGIN_LIMIT di .env / ThrottlerModule).
//   // Lapisan tambahan: captcha (di atas) + lockdown per akun (lihat AuthService.login()).
//   @Throttle({ default: { limit: 5, ttl: 60_000 } })
//   @Post('login')
//   login(@Body() dto: LoginDto) {
//     return this.authService.login(
//       dto.email,
//       dto.password,
//       dto.captchaToken,
//       dto.captchaNonce,
//       dto.website,
//     );
//   }

//   @UseGuards(JwtAuthGuard)
//   @ApiBearerAuth()
//   @Get('me')
//   me(@CurrentUser() user: CurrentUserPayload) {
//     return this.authService.me(user.userId);
//   }

//   @UseGuards(JwtAuthGuard)
//   @ApiBearerAuth()
//   @Post('change-password')
//   changePassword(@CurrentUser() user: CurrentUserPayload, @Body() dto: ChangePasswordDto) {
//     return this.authService.changePassword(user.userId, dto.oldPassword, dto.newPassword);
//   }

//   @UseGuards(JwtAuthGuard)
//   @ApiBearerAuth()
//   @Post('logout')
//   logout() {
//     // Stateless JWT: logout is handled client-side by discarding the token.
//     return { message: 'Logout berhasil' };
//   }
// }

import { Body, Controller, Get, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { CaptchaService } from './captcha.service';
import { LoginDto, ChangePasswordDto } from './dto/login.dto';
import { JwtAuthGuard } from './jwt-auth.guard';
import { CurrentUser, CurrentUserPayload } from './current-user.decorator';
import { ACCESS_TOKEN_COOKIE, getAccessTokenCookieOptions } from '../config/security.config';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private authService: AuthService,
    private captchaService: CaptchaService,
    private config: ConfigService,
  ) {}

  // Soal captcha baru untuk ditampilkan di halaman login (lihat CaptchaService).
  // Sengaja tidak pakai JwtAuthGuard — endpoint ini dipanggil SEBELUM login.
  @Throttle({ default: { limit: () => Number(process.env.THROTTLE_CAPTCHA_LIMIT) || 200, ttl: 60_000 } })
  @Get('captcha')
  getCaptcha() {
    return this.captchaService.generate();
  }

  // Jika user membuka /api/auth/login langsung di browser (HTTP GET),
  // arahkan otomatis ke halaman UI login frontend agar tidak memunculkan 404 Cannot GET.
  @Get('login')
  getLogin(@Req() req: Request, @Res() res: Response) {
    const host = req.headers.host || '';
    // Jika diakses lewat domain production/staging (di balik Nginx reverse proxy),
    // arahkan ke /login di domain yang sama agar tidak nyasar ke domain lain (mis. devgandheng).
    if (host && !host.startsWith('localhost') && !host.startsWith('127.0.0.1')) {
      return res.redirect('/login');
    }
    const corsOrigin = this.config.get<string>('CORS_ORIGIN') || 'http://localhost:5173';
    const origins = corsOrigin.split(',').map((o) => o.trim()).filter(Boolean);
    const target =
      origins.find((o) => o.includes('localhost') || o.includes('5173')) ||
      'http://localhost:5173';
    return res.redirect(`${target}/login`);
  }

  // SECURITY: mitigasi brute-force — maksimal 5 percobaan login per menit per IP,
  // jauh lebih ketat daripada limit umum (lihat THROTTLE_LOGIN_LIMIT di .env / ThrottlerModule).
  // Lapisan tambahan: captcha (di atas) + lockdown per akun (lihat AuthService.login()).
  @Throttle({ default: { limit: () => Number(process.env.THROTTLE_LOGIN_IP_LIMIT) || 150, ttl: 60_000 } })
  @Post('login')
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const session = await this.authService.login(
      dto.email,
      dto.password,
      dto.captchaToken,
      dto.captchaNonce,
      dto.website,
    );
    // SECURITY: token disimpan di cookie httpOnly (tidak bisa dibaca JavaScript),
    // bukan lagi dikembalikan di body JSON untuk disimpan frontend di localStorage
    // (rawan dicuri lewat XSS). Frontend hanya menerima data user untuk keperluan UI.
    res.cookie(ACCESS_TOKEN_COOKIE, session.accessToken, getAccessTokenCookieOptions(this.config));
    return { user: session.user };
  }

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: CurrentUserPayload) {
    return this.authService.me(user.userId);
  }

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Post('change-password')
  changePassword(@CurrentUser() user: CurrentUserPayload, @Body() dto: ChangePasswordDto) {
    return this.authService.changePassword(user.userId, dto.oldPassword, dto.newPassword);
  }

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Post('logout')
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(ACCESS_TOKEN_COOKIE, { path: '/' });
    return { message: 'Logout berhasil' };
  }
}
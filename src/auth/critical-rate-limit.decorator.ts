import { applyDecorators } from '@nestjs/common';
import { ApiTooManyRequestsResponse } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

export function CriticalRateLimit(limit: number) {
  return applyDecorators(
    Throttle({ default: { limit, ttl: 60_000 } }),
    ApiTooManyRequestsResponse({ description: 'Límite de solicitudes excedido' }),
  );
}

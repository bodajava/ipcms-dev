import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

// Opts a route out of the global JwtAuthGuard. Everything is protected by
// default; this is the explicit exception, not the other way around.
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

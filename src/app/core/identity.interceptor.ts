import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { IdentityService } from './identity.service';

export const identityInterceptor: HttpInterceptorFn = (req, next) => {
  if (req.url.includes('/bus-api') || req.url.includes(':3000/api/bus')) {
    return next(req);
  }
  const identity = inject(IdentityService);
  return next(req.clone({ setHeaders: identity.headers() }));
};

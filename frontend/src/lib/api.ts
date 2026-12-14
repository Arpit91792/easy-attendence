import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

export const api = axios.create({
  baseURL: import.meta.env.DEV && import.meta.env.VITE_API_URL
    ? import.meta.env.VITE_API_URL
    : '/api',
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

type RetriableRequest = InternalAxiosRequestConfig & { _authRetry?: boolean };
let refreshRequest: Promise<void> | null = null;

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const request = error.config as RetriableRequest | undefined;
    const url = request?.url ?? '';
    const isAuthEndpoint = /\/auth\/(login|logout|refresh)$/.test(url);
    const isStudentPortalEndpoint =
      /\/student-portal\/(?:login(?:\/challenge)?|logout|me|summary|history(?:\/|$)|attendance\/code)$/.test(url);

    if (
      error.response?.status !== 401 ||
      !request ||
      request._authRetry ||
      isAuthEndpoint ||
      isStudentPortalEndpoint
    ) {
      return Promise.reject(error);
    }

    request._authRetry = true;
    refreshRequest ??= api
      .post('/auth/refresh')
      .then(() => undefined)
      .finally(() => {
        refreshRequest = null;
      });

    try {
      await refreshRequest;
      return api.request(request);
    } catch (refreshError) {
      return Promise.reject(refreshError);
    }
  }
);

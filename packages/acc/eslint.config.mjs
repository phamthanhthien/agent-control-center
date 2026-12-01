import config from '@acc/config/eslint';

// The build copies the Next standalone dashboard and the packaged registry here; they are build output, not source.
export default [{ ignores: ['dashboard/**', 'pack/**'] }, ...config];

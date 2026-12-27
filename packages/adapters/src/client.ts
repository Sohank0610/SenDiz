/** Browser-safe subset: no Node built-ins, no SDKs. */
export * from './platforms';
export * from './text';
export * from './media/specs';
export { stripMp4Metadata } from './media/strip';
export { ALLOWED_UPLOADS, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, isVideo, checkDeclaredUpload } from './media/magic';

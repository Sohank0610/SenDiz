import 'server-only';
import { getDb } from '@sendiz/db';

export const db = () => getDb();

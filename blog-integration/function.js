import { app } from '@azure/functions';
import { createHandler } from './server.js';

app.http('blogSubmission', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'blog-submissions',
  handler: createHandler()
});

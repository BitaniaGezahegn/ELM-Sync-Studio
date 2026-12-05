import { GoogleGenAI } from '@google/genai';
import { getGoogleApiKey } from '../env.js';

let cachedClient: GoogleGenAI | null = null;

export function getGenAIClient(): GoogleGenAI {
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey: getGoogleApiKey(),
      apiVersion: 'v1beta',
      httpOptions: {
        timeout: 600_000,
      },
    });
  }
  return cachedClient;
}

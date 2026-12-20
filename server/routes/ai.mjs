import { decryptSecret, encryptSecret } from '../crypto.mjs';
import { body, reject } from '../http.mjs';
import { log } from '../logger.mjs';
import { requireAuth } from '../auth/rbac.mjs';

const PROVIDERS = ['openai', 'gemini', 'anthropic'];

function buildPrompt(resumeText, job) {
  return [
    'You are a careful career advisor. Compare the candidate résumé against the target job.',
    'Do NOT invent qualifications or claim this is an official ATS score.',
    'Return ONLY valid JSON with keys:',
    '{"summary": string, "matchedSkills": string[], "missingSkills": string[], "experienceAlignment": string, "formattingTips": string[], "actionItems": string[]}',
    '',
    `JOB TITLE: ${job.title}`,
    `COMPANY: ${job.company}`,
    `SKILLS: ${job.skills || 'Not specified'}`,
    `EXPERIENCE: ${job.experience || 'Not specified'}`,
    `DESCRIPTION:\n${(job.description || '').slice(0, 4000)}`,
    '',
    `RESUME:\n${resumeText.slice(0, 20000)}`,
  ].join('\n');
}

function parseJsonResponse(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    return JSON.parse(cleaned);
  } catch {
    return {
      summary: cleaned.slice(0, 1500),
      matchedSkills: [],
      missingSkills: [],
      experienceAlignment: '',
      formattingTips: [],
      actionItems: [],
    };
  }
}

async function callProvider(provider, apiKey, prompt) {
  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw Object.assign(Error('OpenAI rejected the request or key.'), { status: 502 });
    const data = await res.json();
    return parseJsonResponse(data.choices?.[0]?.message?.content);
  }

  if (provider === 'gemini') {
    const url =
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw Object.assign(Error('Gemini rejected the request or key.'), { status: 502 });
    const data = await res.json();
    return parseJsonResponse(data.candidates?.[0]?.content?.parts?.[0]?.text);
  }

  if (provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'claude-3-5-haiku-latest',
        max_tokens: 1200,
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw Object.assign(Error('Anthropic rejected the request or key.'), { status: 502 });
    const data = await res.json();
    return parseJsonResponse(data.content?.[0]?.text);
  }

  reject(400, 'Unsupported AI provider.');
}

export function createAiRoutes(supabase, jobRepo, config) {
  const { admin, unwrap } = supabase;

  async function route(req, res, url, session, json) {
    const path = url.pathname;
    const method = req.method;

    if (path === '/api/ai/credentials' && method === 'GET') {
      requireAuth(session);
      const rows = unwrap(
        await admin
          .from('user_api_credentials')
          .select('provider, key_last4, updated_at')
          .eq('user_id', session.userId),
        'List AI credentials',
      );
      json(200, { credentials: rows || [], persistenceEnabled: Boolean(config.encryptionKey) });
      return true;
    }

    if (path === '/api/ai/credentials' && method === 'PUT') {
      requireAuth(session);
      if (!config.encryptionKey) {
        reject(503, 'Encrypted credential storage is not configured on this server.');
      }
      const input = await body(req);
      const provider = String(input?.provider || '').toLowerCase();
      const apiKey = String(input?.apiKey || '').trim();
      if (!PROVIDERS.includes(provider)) reject(400, 'Choose openai, gemini, or anthropic.');
      if (apiKey.length < 16 || apiKey.length > 512) reject(400, 'Enter a valid provider API key.');
      const ciphertext = encryptSecret(apiKey, config.encryptionKey);
      const last4 = apiKey.slice(-4);
      unwrap(
        await admin.from('user_api_credentials').upsert(
          {
            user_id: session.userId,
            provider,
            key_ciphertext: ciphertext,
            key_last4: last4,
          },
          { onConflict: 'user_id,provider' },
        ),
        'Save encrypted AI credential',
      );
      json(200, { ok: true, provider, key_last4: last4 });
      return true;
    }

    const credDel = /^\/api\/ai\/credentials\/(openai|gemini|anthropic)$/i.exec(path);
    if (credDel && method === 'DELETE') {
      requireAuth(session);
      unwrap(
        await admin
          .from('user_api_credentials')
          .delete()
          .eq('user_id', session.userId)
          .eq('provider', credDel[1].toLowerCase()),
        'Delete AI credential',
      );
      json(200, { ok: true });
      return true;
    }

    if (path === '/api/ai/analyze' && method === 'POST') {
      requireAuth(session, 'Sign in to run AI résumé analysis.');
      const ok = await supabase.checkRateLimit('ai:analyze:' + session.userId, 15, 3600);
      if (!ok) reject(429, 'AI analysis rate limit reached. Try again later.');
      const input = await body(req, 240000);
      if (input?.consent !== true) {
        reject(400, 'Explicit consent is required before sending your résumé to an AI provider.');
      }
      const provider = String(input?.provider || '').toLowerCase();
      if (!PROVIDERS.includes(provider)) reject(400, 'Choose openai, gemini, or anthropic.');

      const resumeText = String(input?.resumeText || '').trim();
      if (resumeText.length < 50 || resumeText.length > 200000) {
        reject(400, 'Provide résumé text between 50 and 200,000 characters.');
      }

      const job = await jobRepo.getJob(input?.jobId);
      if (!job || job.status !== 'Published') reject(404, 'Select a published job to compare against.');

      let apiKey = String(input?.apiKey || '').trim();
      if (!apiKey) {
        if (!config.encryptionKey) {
          reject(400, 'Enter your provider API key (keys are not stored on this server).');
        }
        const stored = unwrap(
          await admin
            .from('user_api_credentials')
            .select('key_ciphertext')
            .eq('user_id', session.userId)
            .eq('provider', provider)
            .maybeSingle(),
          'Load stored AI credential',
        );
        if (!stored) reject(400, 'No saved key found for ' + provider + '. Enter your API key.');
        apiKey = decryptSecret(stored.key_ciphertext, config.encryptionKey);
      }

      let analysis;
      try {
        analysis = await callProvider(provider, apiKey, buildPrompt(resumeText, job));
      } catch (err) {
        log.warn('BYOK provider call failed', { provider, status: err.status || 502 });
        throw Object.assign(
          Error(err.status === 502 ? err.message : 'AI provider unavailable. Try again shortly.'),
          { status: err.status || 502 },
        );
      }

      await admin.from('resume_analyses').insert({
        user_id: session.userId,
        job_id: job.id,
        provider,
        result: analysis,
      });

      json(200, {
        provider,
        job: { id: job.id, title: job.title, company: job.company },
        disclaimer: 'AI-assisted guidance only — not a guaranteed ATS score or hiring outcome.',
        analysis,
      });
      return true;
    }

    return false;
  }

  return { route };
}

const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

function stripJsonFences(text) {
  return text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
}

async function extractMemberData(base64Image) {
  const mediaType = base64Image.startsWith('/9j/') ? 'image/jpeg' : 'image/png';

  const response = await client.messages.create({
    model: 'claude-opus-4-6',
    max_tokens: 1000,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'image',
            source: { type: 'base64', media_type: mediaType, data: base64Image },
          },
          {
            type: 'text',
            text: `Extract member information from this gym signup form or photo. Return ONLY a valid JSON object with these exact keys:
{
  "name": "first and last name, or best guess, or null",
  "phone": "full phone number in international format if possible, or best guess, or null",
  "email": "email address if visible, or null",
  "other": "any other relevant info: membership tier, goals, age, start date, etc. — combine into a single string, or null"
}

Be lenient with unclear handwriting — make reasonable guesses. Always return valid JSON. Do not include markdown fences or explanation.`,
          },
        ],
      },
    ],
  });

  const raw = response.content[0].text;
  return JSON.parse(stripJsonFences(raw));
}

async function generateWhatsAppMessage(member) {
  const details = [
    member.name ? `Name: ${member.name}` : null,
    member.phone ? `Phone: ${member.phone}` : null,
    member.email ? `Email: ${member.email}` : null,
    member.other ? `Additional info: ${member.other}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const response = await client.messages.create({
    model: 'claude-opus-4-6',
    max_tokens: 300,
    messages: [
      {
        role: 'user',
        content: `You're Kristy, a personal trainer and nutrition coach at a London gym. Generate a SHORT, warm, professional WhatsApp message (2-3 sentences max) welcoming the new member and offering to help them get started with training. Be genuine, not salesy. Sign off as Kristy.

Member details:
${details}

Return ONLY the message text — no markdown, no preamble, no explanation.`,
      },
    ],
  });

  return response.content[0].text.trim();
}

app.post('/api/process-image', async (req, res) => {
  try {
    const { base64 } = req.body;

    if (!base64 || typeof base64 !== 'string' || base64.length < 100) {
      return res.status(400).json({ error: 'Invalid or missing base64 image data.' });
    }

    if (!process.env.ANTHROPIC_API_KEY) {
      return res.status(500).json({ error: 'ANTHROPIC_API_KEY environment variable is not set.' });
    }

    const member = await extractMemberData(base64);
    const message = await generateWhatsAppMessage(member);

    res.json({ member, message });
  } catch (err) {
    console.error('Error processing image:', err);

    if (err instanceof SyntaxError) {
      return res.status(422).json({ error: 'Could not parse member data from image. Please try a clearer photo.' });
    }

    if (err.status === 401) {
      return res.status(500).json({ error: 'Invalid Anthropic API key. Check your ANTHROPIC_API_KEY.' });
    }

    if (err.status === 429) {
      return res.status(429).json({ error: 'Rate limit reached. Please wait a moment and try again.' });
    }

    res.status(500).json({ error: err.message || 'Unexpected server error.' });
  }
});

app.listen(PORT, () => {
  console.log(`Gym Lead Extractor running at http://localhost:${PORT}`);
});

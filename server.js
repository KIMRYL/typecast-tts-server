import express from "express";
import crypto from "crypto";
import fs from "fs/promises";
import path from "path";

const app = express();
app.use(express.json({ limit: "1mb" }));

app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Headers", "*");
  res.header("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  next();
});

const PORT = process.env.PORT || 3000;
const CACHE_DIR = path.join(process.cwd(), "tts-cache");
const TYPECAST_API_KEY = process.env.TYPECAST_API_KEY || "";

const DEFAULT_MODEL = "ssfm-v30";
const DEFAULT_FORMAT = "mp3";
const DEFAULT_VOICE_ID = "tc_68785db8ba9cd7503f27d921";

function makeCacheKey(body) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(body))
    .digest("hex");
}

async function exists(filepath) {
  try {
    await fs.access(filepath);
    return true;
  } catch {
    return false;
  }
}

function clampTempo(rate) {
  const n = Number(rate);
  if (isNaN(n)) return 1.0;
  return Math.max(0.5, Math.min(2.0, n));
}

function clampPitch(pitch) {
  const n = Number(pitch);
  if (isNaN(n)) return 0;
  return Math.max(-12, Math.min(12, n));
}

app.get("/", (req, res) => {
  res.json({
    ok: true,
    message: "Typecast TTS server is running",
    hasKey: !!TYPECAST_API_KEY
  });
});

app.post("/tts/render", async (req, res) => {
  try {
    if (!TYPECAST_API_KEY) {
      return res.status(500).json({
        error: "TYPECAST_API_KEY가 설정되지 않았습니다."
      });
    }

    const {
      text,
      voice_id = DEFAULT_VOICE_ID,
      model = DEFAULT_MODEL,
      format = DEFAULT_FORMAT,
      prompt = {},
      output = {}
    } = req.body || {};

    const cleanText = String(text || "").trim();

    if (!cleanText) {
      return res.status(400).json({
        error: "text가 비어 있습니다."
      });
    }

    const requestBody = {
      text: cleanText,
      voice_id,
      model,
      prompt: {
        emotion_type: prompt.emotion_type || "preset",
        emotion_preset: prompt.emotion_preset || "normal",
        emotion_intensity:
          prompt.emotion_intensity != null ? Number(prompt.emotion_intensity) : 1.0
      },
      output: {
        audio_format: output.audio_format || format,
        audio_tempo: clampTempo(output.audio_tempo),
        audio_pitch: clampPitch(output.audio_pitch)
      }
    };

    const cacheKey = makeCacheKey(requestBody);
    const filename = `${cacheKey}.${requestBody.output.audio_format}`;
    const filepath = path.join(CACHE_DIR, filename);

    await fs.mkdir(CACHE_DIR, { recursive: true });

    if (await exists(filepath)) {
      return res.json({
        ok: true,
        cached: true,
        url: `/tts/cache/${filename}`
      });
    }

    const tcRes = await fetch("https://api.typecast.ai/v1/text-to-speech", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-KEY": TYPECAST_API_KEY
      },
      body: JSON.stringify(requestBody)
    });

    if (!tcRes.ok) {
      const errText = await tcRes.text();
      return res.status(tcRes.status).json({
        error: "Typecast 요청 실패",
        detail: errText,
        requestBody
      });
    }

    const arrayBuffer = await tcRes.arrayBuffer();
    await fs.writeFile(filepath, Buffer.from(arrayBuffer));

    return res.json({
      ok: true,
      cached: false,
      url: `/tts/cache/${filename}`
    });
  } catch (err) {
    return res.status(500).json({
      error: "서버 오류",
      detail: err instanceof Error ? err.message : String(err)
    });
  }
});

app.use("/tts/cache", express.static(CACHE_DIR));

app.listen(PORT, () => {
  console.log(`TTS server listening on port ${PORT}`);
});

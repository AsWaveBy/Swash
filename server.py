import json
import os
import sys
import ctypes
from base64 import b64decode, b64encode
from ctypes import POINTER, Structure, byref, c_char, c_void_p, cast, string_at
from ctypes.wintypes import DWORD
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

import requests


SOURCE_ROOT = Path(__file__).resolve().parent
ROOT = Path(getattr(sys, "_MEIPASS", SOURCE_ROOT))
CONFIG_ROOT = Path(sys.executable).resolve().parent if getattr(sys, "frozen", False) else SOURCE_ROOT
USER_CONFIG_ROOT = Path(os.getenv("APPDATA", CONFIG_ROOT)) / "Swash"
USER_CONFIG_PATH = USER_CONFIG_ROOT / "config.json"
HOST = os.getenv("SWASH_HOST", "127.0.0.1")
PORT = int(os.getenv("SWASH_PORT", "8000"))
OPENAI_URL = "https://api.openai.com"
DEFAULT_MODEL = "gpt-6-luna"


class DataBlob(Structure):
    _fields_ = [("size", DWORD), ("data", POINTER(c_char))]


def _blob(data=b""):
    buffer = (c_char * len(data)).from_buffer_copy(data) if data else None
    return DataBlob(len(data), cast(buffer, POINTER(c_char))), buffer


def protect_secret(secret):
    if not secret:
        return ""
    if os.name != "nt":
        return b64encode(secret.encode("utf-8")).decode("ascii")
    source, source_buffer = _blob(secret.encode("utf-8"))
    result = DataBlob()
    if not ctypes.windll.crypt32.CryptProtectData(byref(source), None, None, None, None, 0, byref(result)):
        raise OSError("Windows could not protect the API key")
    try:
        return b64encode(string_at(result.data, result.size)).decode("ascii")
    finally:
        ctypes.windll.kernel32.LocalFree(cast(result.data, c_void_p))


def unprotect_secret(protected):
    if not protected:
        return ""
    raw = b64decode(protected)
    if os.name != "nt":
        return raw.decode("utf-8")
    source, source_buffer = _blob(raw)
    result = DataBlob()
    if not ctypes.windll.crypt32.CryptUnprotectData(byref(source), None, None, None, None, 0, byref(result)):
        raise OSError("Windows could not read the saved API key")
    try:
        return string_at(result.data, result.size).decode("utf-8")
    finally:
        ctypes.windll.kernel32.LocalFree(cast(result.data, c_void_p))


def read_user_config():
    if not USER_CONFIG_PATH.is_file():
        return {}
    try:
        data = json.loads(USER_CONFIG_PATH.read_text(encoding="utf-8"))
        if data.get("api_key_protected"):
            data["api_key"] = unprotect_secret(data["api_key_protected"])
        return data
    except (OSError, ValueError, TypeError):
        return {}


def provider_url(settings):
    return (settings.get("OPENAI_BASE_URL") or settings.get("OPENAI_API_BASE") or "").strip().rstrip("/")


def load_model_config():
    saved = read_user_config()
    env_url = provider_url(os.environ)
    file_url = provider_url(DOTENV)
    provider = (saved.get("base_url") or env_url or file_url or OPENAI_URL).strip().rstrip("/")
    # A higher-priority URL must never inherit a key meant for a different provider.
    if "api_key_protected" in saved:
        key = saved.get("api_key", "") if saved.get("base_url") else ""
    elif os.getenv("OPENAI_API_KEY"):
        key = os.getenv("OPENAI_API_KEY") if provider == (env_url or OPENAI_URL) else ""
    else:
        key = DOTENV.get("OPENAI_API_KEY", "") if provider == (file_url or OPENAI_URL) else ""
    return {
        "base_url": provider,
        "api_key": key,
        "model": saved.get("model") or os.getenv("OPENAI_MODEL") or DEFAULT_MODEL,
        "autocomplete_model": saved.get("autocomplete_model") or os.getenv("OPENAI_AUTOCOMPLETE_MODEL") or DEFAULT_MODEL,
        "api_style": (saved.get("api_style") or os.getenv("OPENAI_API_STYLE") or "chat").lower(),
    }


def public_config():
    config = MODEL_CONFIG.copy()
    configured = bool(config.pop("api_key"))
    return {**config, "configured": configured, "api_key_set": configured}


def desktop_mode():
    return bool(getattr(sys, "frozen", False) or os.getenv("SWASH_DESKTOP") == "1")


def validate_model_config(data):
    if not isinstance(data, dict):
        raise ValueError("Enter model settings")
    base_url = str(data.get("base_url", "")).strip().rstrip("/")
    parsed = urlparse(base_url)
    if (parsed.scheme not in {"http", "https"} or not parsed.hostname
            or parsed.username is not None or parsed.query or parsed.fragment or parsed.params):
        raise ValueError("Enter a valid provider URL")
    if parsed.scheme != "https" and parsed.hostname not in {"localhost", "127.0.0.1", "::1"}:
        raise ValueError("The provider URL must use HTTPS")
    model = str(data.get("model", "")).strip()
    autocomplete_model = str(data.get("autocomplete_model", "")).strip()
    if not model or len(model) > 160 or not autocomplete_model or len(autocomplete_model) > 160:
        raise ValueError("Enter valid model names")
    api_style = str(data.get("api_style", "chat")).lower()
    if api_style not in {"chat", "responses"}:
        raise ValueError("API type must be chat or responses")
    api_key = data.get("api_key", "")
    if not isinstance(api_key, str) or len(api_key) > 1000:
        raise ValueError("Enter a valid API key")
    api_key = api_key.strip()
    current = MODEL_CONFIG
    if data.get("clear_api_key"):
        api_key = ""
    elif not api_key and base_url == current["base_url"]:
        api_key = current["api_key"]
    elif not api_key and current["api_key"]:
        raise ValueError("Enter a new API key for this provider")
    return {
        "api_key": api_key,
        "base_url": base_url,
        "model": model,
        "autocomplete_model": autocomplete_model,
        "api_style": api_style,
    }


def save_user_config(data):
    global MODEL_CONFIG
    config = validate_model_config(data)
    stored = config.copy()
    stored["api_key_protected"] = protect_secret(stored.pop("api_key"))
    USER_CONFIG_ROOT.mkdir(parents=True, exist_ok=True)
    temporary = USER_CONFIG_PATH.with_suffix(".tmp")
    temporary.write_text(json.dumps(stored, indent=2), encoding="utf-8")
    temporary.replace(USER_CONFIG_PATH)
    # A request keeps its own snapshot, even if the provider changes while it runs.
    MODEL_CONFIG = {**config, "revision": os.urandom(12).hex()}
    return public_config()


def load_dotenv():
    configured_path = os.getenv("SWASH_ENV_FILE")
    candidates = [Path(configured_path).expanduser()] if configured_path else []
    candidates.extend([
        CONFIG_ROOT / ".env",
        Path(os.getenv("APPDATA", CONFIG_ROOT)) / "Swash" / ".env",
    ])
    path = next((candidate for candidate in candidates if candidate.is_file()), None)
    if path is None:
        return {}
    provider_settings = {}
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key.upper() in {"OPENAI_BASE_URL", "OPENAI_API_BASE", "OPENAI_API_KEY"}:
            provider_settings.setdefault(key.upper(), value)
        else:
            os.environ.setdefault(key, value)
    return provider_settings


def responses_url(base_url):
    base = base_url.rstrip("/")
    if base.endswith("/responses"):
        return base
    if base.endswith("/v1"):
        return f"{base}/responses"
    return f"{base}/v1/responses"


def normalize_completion_text(text):
    return text.translate(str.maketrans({"’": "'", "‘": "'", "“": '"', "”": '"', "–": "-", "—": "-", "…": "..."}))


def incomplete_output(data):
    return (
        data.get("error") is not None or data.get("incomplete_details") is not None
        or data.get("truncated") or data.get("incomplete")
        or data.get("complete", True) is not True or data.get("success", True) is not True
        or data.get("status", "completed") not in ("completed", "success", "ok")
        or data.get("finish_reason", "stop") != "stop"
    )


DOTENV = load_dotenv()
MODEL_CONFIG = {**load_model_config(), "revision": os.urandom(12).hex()}


class SwashHandler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".css": "text/css"}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        try:
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
            return

    def do_GET(self):
        if self.path == "/api/status":
            config = MODEL_CONFIG
            self.send_json(200, {
                "configured": bool(config["api_key"]),
                "model": config["model"],
                "autocomplete_model": config["autocomplete_model"],
                "api_style": config["api_style"],
                "revision": config["revision"],
                "desktop": desktop_mode(),
            })
            return
        if self.path == "/api/config":
            if not desktop_mode():
                self.send_json(404, {"error": "Not found"})
                return
            self.send_json(200, public_config())
            return
        super().do_GET()

    def do_POST(self):
        if self.path in {"/api/config", "/api/config/test"}:
            if not desktop_mode():
                self.send_json(404, {"error": "Not found"})
                return
            try:
                request_data = self.read_json_body(10_000)
                if self.path == "/api/config":
                    self.send_json(200, save_user_config(request_data))
                else:
                    self.send_json(200, self.test_model_config(request_data))
            except ValueError as error:
                self.send_json(400, {"error": str(error)})
            except RuntimeError as error:
                self.send_json(502, {"error": str(error)})
            except requests.RequestException:
                self.send_json(502, {"error": "Connection failed. Check the URL, key, model and API type."})
            return
        if self.path not in {"/api/complete", "/api/complete-stream", "/api/assist", "/api/chat", "/api/review"}:
            self.send_json(404, {"error": "Not found"})
            return

        self.config = MODEL_CONFIG
        if not self.config["api_key"]:
            self.send_json(503, {"error": "OPENAI_API_KEY is not configured"})
            return

        try:
            request_data = self.read_json_body(20_000)
            if self.path == "/api/review":
                result = self.model_review(request_data)
                self.send_json(200, result)
                return
            if self.path == "/api/chat":
                if request_data.get("history") and request_data.get("revision") != self.config["revision"]:
                    raise ValueError("Model settings changed. Reopen the app before continuing this chat.")
                reply = self.model_chat(request_data)
                self.send_json(200, {"reply": reply})
                return
            if self.path == "/api/assist":
                result = self.model_assist(request_data)
                self.send_json(200, result)
                return
            text = str(request_data.get("text", ""))[-6000:]
            mode = request_data.get("mode", "phrase")
            if mode not in {"word", "phrase", "sentence"} or not text.strip():
                raise ValueError("Invalid completion request")
            if self.path == "/api/complete-stream":
                if self.config["api_style"] != "chat":
                    raise ValueError("Streaming requires Chat Completions. Use /api/complete for Responses.")
                self.stream_completion(request_data, text, mode)
                return
            suggestion = self.model_completion(request_data, text, mode)
            self.send_json(200, {"suggestion": suggestion, "kind": mode})
        except ValueError as error:
            self.send_json(400, {"error": str(error)})
        except RuntimeError as error:
            self.send_json(502, {"error": str(error)})
        except requests.HTTPError as error:
            status = error.response.status_code if error.response is not None else "unknown"
            self.send_json(502, {"error": f"Model API returned {status}"})
        except requests.RequestException:
            self.send_json(502, {"error": "Model connection was interrupted. Please try again."})
        except Exception:
            self.send_json(500, {"error": "Model request failed."})

    def read_json_body(self, maximum):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > maximum:
            raise ValueError("Invalid request size")
        return json.loads(self.rfile.read(length))

    def test_model_config(self, request_data):
        self.config = validate_model_config(request_data)
        if not self.config["api_key"]:
            raise ValueError("Enter an API key before testing")
        self.model_text("Check connectivity.", "Reply with OK.", 32)
        return {"ok": True, "message": "Review model replied. Review, chat, writing tools and autocomplete are still untested."}

    def model_review(self, request_data):
        text = request_data.get("text", "")
        level = request_data.get("level", "natural")
        writing_format = request_data.get("format", "letter")
        audience = request_data.get("audience", "general reader")
        tone = request_data.get("tone", "natural")
        if not isinstance(text, str) or not text.strip():
            raise ValueError("Draft cannot be empty")
        if len(text) > 7000:
            raise ValueError("Shorten the draft to 7,000 characters or fewer for review.")
        instructions = (
            "You review English writing for a Chinese learner. Infer the writer's communicative intent from the whole draft, then identify only real, useful issues: "
            "grammar, awkward collocation, repetition, unclear meaning, or tone mismatch. Do not overcorrect acceptable personal style. "
            "Return valid JSON only: {\"intent\":\"one concise Chinese sentence\",\"issues\":[{\"quote\":\"exact substring copied from draft\","
            "\"replacement\":\"improved English\",\"message\":\"concise Chinese explanation\",\"category\":\"grammar|clarity|wording|repetition|tone\",\"severity\":\"warning|suggestion\"}]}. "
            "Return at most 5 non-overlapping issues. Every quote must exactly match the draft."
        )
        prompt = f"Format: {writing_format}\nAudience: {audience}\nDesired tone: {tone}\nLearner level: {level}\nDraft:\n{text}"
        output = self.model_text(instructions, prompt, 700)
        cleaned = output.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
        try:
            result = json.loads(cleaned)
        except json.JSONDecodeError:
            raise RuntimeError("Review failed. The model returned invalid JSON.") from None
        if (not isinstance(result, dict) or not isinstance(result.get("issues"), list)
                or len(result["issues"]) > 5 or not isinstance(result.get("intent", ""), str)
                or incomplete_output(result)):
            raise RuntimeError("Review failed. The model returned an invalid review.")
        issues = []
        for issue in result["issues"]:
            if (not isinstance(issue, dict)
                    or not all(isinstance(issue.get(k), str) and issue[k].strip() for k in ("quote", "replacement", "message"))
                    or issue["quote"] == issue["replacement"]
                    or issue.get("severity", "suggestion") not in ("warning", "suggestion")
                    or not isinstance(issue.get("category", ""), str)):
                raise RuntimeError("Review failed. The model returned an invalid suggestion.")
            if issue["quote"] in text:
                issues.append(issue)
        if result["issues"] and not issues:
            raise RuntimeError("Review failed. No suggestions matched the draft.")
        return {"intent": result.get("intent", ""), "issues": issues}

    def model_chat(self, request_data):
        message = str(request_data.get("message", "")).strip()[:2000]
        context = str(request_data.get("context", ""))[-5000:]
        selection = str(request_data.get("selection", ""))[:2000]
        history = request_data.get("history", [])[-8:]
        if not message:
            raise ValueError("Message cannot be empty")
        transcript = "\n".join(
            f"{item.get('role', 'user')}: {str(item.get('content', ''))[:1000]}"
            for item in history if isinstance(item, dict)
        )
        instructions = (
            "You are Swash's bilingual English writing tutor. Help a Chinese learner understand and improve their own writing. "
            "Reply primarily in concise Chinese, keeping English examples where useful. Explain tone and nuance plainly, adapt to the learner, "
            "and never replace their whole draft unless asked. When suggesting English, give an immediately usable version."
        )
        prompt = f"Current draft:\n{context}\n\nSelected text:\n{selection or '(none)'}\n\nRecent conversation:\n{transcript or '(none)'}\n\nLearner: {message}"
        return self.model_text(instructions, prompt, 500).strip()

    def model_assist(self, request_data):
        action = request_data.get("action")
        text = str(request_data.get("text", "")).strip()[:6000]
        context = str(request_data.get("context", ""))[-3000:]
        level = request_data.get("level", "natural")
        if action == "polish_subject":
            if not text:
                raise ValueError("Add a subject first")
            instructions = (
                "You help a Chinese learner write a friendly English letter subject. "
                "Return valid JSON only: {\"suggestions\":[{\"text\":\"...\",\"meaning\":\"Chinese meaning\",\"tone\":\"short Chinese tone note\"}]}. "
                "Give exactly 3 natural subjects, each under 8 words. Every suggestion must differ meaningfully from the current subject. "
                "Preserve the user's intended meaning and avoid marketing language."
            )
            prompt = f"Current subject: {text}\nLetter context: {context}"
        elif action == "polish_text":
            if not text:
                raise ValueError("Select or place the cursor in some text first")
            instructions = (
                "You help a Chinese learner polish one piece of English writing. Return valid JSON only: "
                "{\"suggestions\":[{\"text\":\"...\",\"meaning\":\"Chinese meaning\",\"tone\":\"short Chinese note about tone and difference\"}]}. "
                "Give exactly 3 alternatives: clear and simple, natural and friendly, and slightly more expressive. Preserve the original meaning. "
                f"Keep every version appropriate for a {level} English learner and do not make it unnecessarily difficult."
            )
            prompt = f"Text to polish:\n{text}\n\nNearby draft context:\n{context}"
        elif action in {"explain", "simplify"}:
            if not text:
                raise ValueError("Select or place the cursor in some text first")
            instructions = (
                "You are a patient bilingual English writing tutor for a Chinese learner. Return valid JSON only with keys "
                "translation, explanation, simpler. translation is an accurate natural Chinese translation. explanation is concise Chinese explaining "
                "the useful phrase, tone, or grammar. simpler is a clear English rewrite that keeps the original meaning. "
                f"The learner's target level is {level}."
            )
            prompt = f"Explain and simplify this English text:\n{text}"
        else:
            raise ValueError("Invalid assist action")

        output = self.model_text(instructions, prompt, 350)
        cleaned = output.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
        try:
            result = json.loads(cleaned)
        except json.JSONDecodeError:
            result = {"translation": "", "explanation": output, "simpler": text}
        result["source"] = text
        return result

    def model_post(self, instructions, prompt, limit, autocomplete=False, stream=False):
        config = self.config
        model = config["autocomplete_model" if autocomplete else "model"]
        url = responses_url(config["base_url"])
        official = urlparse(url).hostname == "api.openai.com"
        payload = {"model": model}
        if config["api_style"] == "responses":
            payload.update(instructions=instructions, input=prompt, max_output_tokens=limit, store=False)
            if model == DEFAULT_MODEL:
                payload["reasoning"] = {"effort": "none"}
        elif config["api_style"] == "chat":
            url = url.removesuffix("/responses") + "/chat/completions"
            payload["messages"] = [{"role": "system", "content": instructions}, {"role": "user", "content": prompt}]
            payload["stream"] = stream
            payload["max_completion_tokens" if official or model == DEFAULT_MODEL else "max_tokens"] = limit
            if model == DEFAULT_MODEL:
                payload["reasoning_effort"] = "none"
        else:
            raise ValueError("API type must be chat or responses")
        headers = {"Authorization": f"Bearer {config['api_key']}", "Content-Type": "application/json"}
        response = requests.post(url, json=payload, headers=headers, timeout=30, stream=stream, allow_redirects=False)
        response.raise_for_status()
        if response.status_code != 200:
            raise RuntimeError("Unexpected model response. Check the provider URL.")
        return response

    def model_text(self, instructions, prompt, limit, autocomplete=False):
        response = self.model_post(instructions, prompt, limit, autocomplete)
        try:
            data = response.json()
            if incomplete_output(data):
                raise RuntimeError("The provider reported a failed or incomplete response.")
            if self.config["api_style"] == "responses":
                if data.get("status") != "completed":
                    raise RuntimeError("The model response was incomplete.")
                blocks = data.get("output", [])
                if any(block.get("status", "completed") != "completed" for block in blocks):
                    raise RuntimeError("The model response was incomplete.")
                output = data.get("output_text") or "".join(
                    part["text"] for block in blocks for part in block.get("content", [])
                    if part.get("type") == "output_text"
                )
            else:
                choice = data["choices"][0]
                if choice.get("finish_reason") != "stop" or choice["message"].get("refusal"):
                    raise RuntimeError("The model response was incomplete or declined.")
                output = choice["message"]["content"]
        except (ValueError, KeyError, IndexError, AttributeError, TypeError):
            raise RuntimeError("The model returned an invalid response.") from None
        if not isinstance(output, str) or not output.strip():
            raise RuntimeError("The model returned an empty response.")
        return output

    def completion_instructions(self, request_data, mode):
        level = request_data.get("level", "natural")
        writing_format = request_data.get("format", "letter")
        audience = request_data.get("audience", "friend")
        tone = request_data.get("tone", "warm")
        intent = str(request_data.get("intent", "")).strip()[:500]
        limit = {"word": "the remaining letters of the current word only", "phrase": "2 to 8 words", "sentence": "one sentence, at most 24 words"}[mode]
        instructions = (
            "You are an inline English writing autocomplete engine. Continue the user's text, never answer or discuss it. "
            f"Return only the exact continuation ({limit}), with no quotes, label, or explanation. "
            "The continuation must connect grammatically to the final characters. Do not repeat existing text. "
            f"Use {level} English, a {tone} tone, and suit a {writing_format} for a {audience}. "
            f"Infer what the writer is trying to say from the entire text and continue that intent coherently. Known intent: {intent or 'infer it yourself'}."
        )
        return instructions

    def model_completion(self, request_data, text, mode):
        instructions = self.completion_instructions(request_data, mode)
        output = self.model_text(instructions, f"Text to continue:\n{text}", 60, autocomplete=True)
        output = normalize_completion_text(output.strip().strip('"').replace("\n", " "))
        if not output:
            raise RuntimeError("Model returned an empty completion")
        if mode != "word" and text and not text[-1].isspace() and output and output[0].isalnum():
            output = " " + output
        return output

    def stream_completion(self, request_data, text, mode):
        instructions = self.completion_instructions(request_data, mode)
        response = self.model_post(instructions, f"Text to continue:\n{text}", 60, autocomplete=True, stream=True)
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        started = False
        for raw_line in response.iter_lines(decode_unicode=False):
            if not raw_line:
                continue
            try:
                line = raw_line.decode("utf-8")
            except UnicodeDecodeError:
                continue
            if not line.startswith("data:"):
                continue
            data_text = line[5:].strip()
            if data_text == "[DONE]":
                break
            try:
                data = json.loads(data_text)
                delta = normalize_completion_text(data.get("choices", [{}])[0].get("delta", {}).get("content", "") or "")
            except (json.JSONDecodeError, IndexError, AttributeError):
                continue
            if not delta:
                continue
            if not started:
                delta = delta.lstrip().strip('"')
                if text and not text[-1].isspace() and delta and delta[0].isalnum():
                    delta = " " + delta
                started = True
            self.wfile.write(delta.encode("utf-8"))
            self.wfile.flush()

    def log_message(self, fmt, *args):
        print(f"{self.address_string()} - {fmt % args}")


if __name__ == "__main__":
    print(f"Swash running at http://{HOST}:{PORT}")
    ThreadingHTTPServer((HOST, PORT), SwashHandler).serve_forever()

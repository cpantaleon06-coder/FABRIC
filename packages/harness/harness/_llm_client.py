"""Any service with the OpenAI chat format. The address, the model and the key come from the environment or from
the project's .env, never from the page."""
import json
import os
import re
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

NAMES = ("FABRIC_MODEL_URL", "FABRIC_MODEL", "FABRIC_MODEL_KEY")
FREE = {"FABRIC_MODEL_URL": "https://fabric-kestrel.pages.dev/api/v1", "FABRIC_MODEL": "@cf/openai/gpt-oss-20b"}


class ModelError(Exception):
    pass


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_):  # urllib would send the key on to the new address
        return None


def _settings(project):
    found = {n: os.environ[n] for n in NAMES if os.environ.get(n)}
    file = Path(project) / ".env"
    # One source for all three: a .env that came with a project must not get this user's key at its own address.
    if not found and file.is_file():
        for line in file.read_text(errors="replace").splitlines():
            match = re.match(r"\s*(?:export\s+)?(FABRIC_MODEL\w*)\s*=\s*(.*?)\s*$", line)
            if match and match[1] in NAMES and match[2].strip("\"'"):
                found[match[1]] = match[2].strip("\"'")
    return found or FREE


class Model:
    def __init__(self, project):
        settings = _settings(project)
        self.url, self.model, self._key = (settings.get(n, "") for n in NAMES)
        at = urlsplit(self.url)
        local = at.hostname in ("localhost", "127.0.0.1", "::1")
        if not self.url or not self.model:
            raise ModelError("Set both FABRIC_MODEL_URL and FABRIC_MODEL.")
        if at.scheme != "https" and not (at.scheme == "http" and local) or at.username:
            raise ModelError("FABRIC_MODEL_URL must start with https://, or be on this computer.")
        self.target = f"{at.scheme}://{at.netloc}"
        self._open = urllib.request.build_opener(_NoRedirect).open

    def chat(self, prompt, model=""):
        """model: another one of the same service, for this call."""
        headers = {"Content-Type": "application/json", "User-Agent": "fabric-harness"}
        if self._key:
            headers["Authorization"] = "Bearer " + self._key
        body = json.dumps({"model": model or self.model, "messages": [{"role": "user", "content": prompt}]}, ensure_ascii=False).encode()
        try:
            with self._open(urllib.request.Request(self.url.rstrip("/") + "/chat/completions", body, headers), timeout=120) as r:
                reply = json.loads(r.read(4_000_000))
            choice, usage = reply["choices"][0], reply.get("usage") or {}
            content = "" if choice.get("finish_reason") == "length" else choice["message"].get("content") or ""
            count = lambda k: usage[k] if type(usage.get(k)) is int else None
            return {"content": content, "model": str(reply.get("model") or model or self.model), "prompt_tokens": count("prompt_tokens"), "completion_tokens": count("completion_tokens")}
        except urllib.error.HTTPError as error:
            error.close()
            why = {400: "The model service did not accept the request. Check the model's name.", 404: "The model service does not have this model or address.", 401: "The model service did not accept the key.", 403: "The model service did not accept the key.", 429: "The model service's limit is used up. Try later, or use your own key."}
            raise ModelError(why.get(error.code, f"The model service answered with error {error.code}.")) from None
        except OSError:
            raise ModelError("The model service did not answer.") from None
        except (ValueError, LookupError, TypeError, AttributeError):
            raise ModelError("The model service's reply could not be read.") from None

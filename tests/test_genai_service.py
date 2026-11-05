import base64
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "genai_service"))
from main import RequestError, analyze_media, build_analysis_prompt, parse_media_request


class GenAIServiceTests(unittest.TestCase):
    def test_parses_valid_image_request(self):
        payload = {
            "mime_type": "image/jpeg",
            "media_base64": base64.b64encode(b"test-image").decode("ascii"),
            "prompt": "Check the entrance.",
        }

        mime_type, media_bytes, prompt = parse_media_request(payload)

        self.assertEqual(mime_type, "image/jpeg")
        self.assertEqual(media_bytes, b"test-image")
        self.assertEqual(prompt, "Check the entrance.")

    def test_rejects_unsupported_media_type(self):
        with self.assertRaises(RequestError):
            parse_media_request({"mime_type": "application/octet-stream", "media_base64": "dGVzdA=="})

    def test_rejects_invalid_base64(self):
        with self.assertRaises(RequestError):
            parse_media_request({"mime_type": "image/png", "media_base64": "not base64!"})

    def test_rejects_long_prompts(self):
        with self.assertRaises(RequestError):
            parse_media_request({
                "mime_type": "image/png",
                "media_base64": "dGVzdA==",
                "prompt": "x" * 1001,
            })

    def test_prompt_requests_json_and_respects_cctv_scope(self):
        prompt = build_analysis_prompt("video/mp4", "Entrance camera")

        self.assertIn("video footage", prompt)
        self.assertIn("Return only valid JSON", prompt)
        self.assertIn("Entrance camera", prompt)

    @patch("google.genai.Client")
    def test_analysis_passes_api_key_to_python_client_at_runtime(self, client_factory):
        expected_result = {"threat_detected": False}
        client = client_factory.return_value
        client.models.generate_content.return_value.text = json.dumps(expected_result)

        result = analyze_media("image/jpeg", b"test-image", "", "runtime-test-key", "test-model")

        client_factory.assert_called_once_with(api_key="runtime-test-key")
        self.assertEqual(result, expected_result)


if __name__ == "__main__":
    unittest.main()

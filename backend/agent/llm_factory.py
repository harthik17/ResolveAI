"""
ResolveAI Phase 3 — Configurable LLM Provider Factory.
Switches cleanly via LLM_PROVIDER env var: gemini | openai_compatible | ollama.
"""
from __future__ import annotations

import os
from typing import Dict


def get_llm_config() -> Dict[str, str]:
    provider = os.getenv("LLM_PROVIDER", "gemini").strip().lower()
    if provider == "openai_compatible":
        return {
            "provider": "openai_compatible",
            "model": os.getenv("OPENAI_MODEL", "gpt-4o-mini"),
            "base_url": os.getenv("OPENAI_API_BASE", ""),
            "configured": str(bool(os.getenv("OPENAI_API_KEY") and os.getenv("OPENAI_API_BASE"))),
        }
    if provider == "ollama":
        return {
            "provider": "ollama",
            "model": os.getenv("OLLAMA_MODEL", "llama3.2:3b"),
            "base_url": os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434"),
            "configured": str(bool(os.getenv("OLLAMA_BASE_URL"))),
        }
    return {
        "provider": "gemini",
        "model": os.getenv("GEMINI_MODEL", "gemini-helium"),
        "configured": str(bool(os.getenv("GEMINI_API_KEY"))),
    }


def generate_grounded_text(system_instruction: str, user_prompt: str) -> str:
    cfg = get_llm_config()
    provider = cfg["provider"]
    if provider == "gemini":
        api_key = os.getenv("GEMINI_API_KEY", "").strip()
        if not api_key:
            raise RuntimeError("GEMINI_API_KEY is not set in environment.")
        from google import genai

        client = genai.Client(api_key=api_key)
        interaction = client.interactions.create(
            model=cfg["model"],
            system_instruction=system_instruction,
            input=user_prompt,
            store=False,
        )
        return interaction.output_text or ""

    if provider == "openai_compatible":
        from openai import OpenAI

        client = OpenAI(base_url=cfg["base_url"], api_key=os.getenv("OPENAI_API_KEY", ""))
        resp = client.chat.completions.create(
            model=cfg["model"],
            messages=[
                {"role": "system", "content": system_instruction},
                {"role": "user", "content": user_prompt},
            ],
        )
        return resp.choices[0].message.content or ""

    import ollama

    resp = ollama.chat(
        model=cfg["model"],
        messages=[
            {"role": "system", "content": system_instruction},
            {"role": "user", "content": user_prompt},
        ],
    )
    return resp["message"]["content"]

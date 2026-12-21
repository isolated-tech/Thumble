"""Features that ship in the code but stay hidden until turned on."""
import os


def chatgpt_pairing():
    # "Pair through ChatGPT" shares a temporary pairing QR through the Thumble account.
    # Hidden by default (Dec 2026); the cloud side stays deployed. THUMBLE_CHATGPT_PAIRING=1 shows it.
    return os.environ.get('THUMBLE_CHATGPT_PAIRING') == '1'

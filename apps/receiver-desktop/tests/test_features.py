import unittest
from unittest.mock import patch

from thumble_receiver.features import chatgpt_pairing


class FeatureFlagTests(unittest.TestCase):
    def test_chatgpt_pairing_is_hidden_unless_turned_on(self):
        with patch.dict('os.environ', {}, clear=True):
            self.assertFalse(chatgpt_pairing())
        for value in ('0', 'true', ''):
            with patch.dict('os.environ', {'THUMBLE_CHATGPT_PAIRING': value}, clear=True):
                self.assertFalse(chatgpt_pairing())
        with patch.dict('os.environ', {'THUMBLE_CHATGPT_PAIRING': '1'}, clear=True):
            self.assertTrue(chatgpt_pairing())


if __name__ == '__main__':
    unittest.main()

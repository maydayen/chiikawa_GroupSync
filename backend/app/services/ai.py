"""Central integration boundary. Never simulate an AI provider response."""
class AIService:
    async def analyze_requirements(self, text: str):
        raise NotImplementedError("Configure an AI provider and authorization before enabling analysis.")

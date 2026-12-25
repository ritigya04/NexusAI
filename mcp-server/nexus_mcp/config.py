from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    nexus_api_url: str = "http://localhost:8000"
    nexus_api_token: str = ""
    request_timeout: float = 60.0
    # Streamable HTTP transport
    mcp_host: str = "127.0.0.1"
    mcp_port: int = 8765
    # Optional shared secret that MCP clients must send as "Authorization: Bearer <value>" when the HTTP
    # transport is exposed beyond localhost. Leave empty for local STDIO/localhost use.
    mcp_server_token: str = ""

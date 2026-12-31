"""Tencent Cloud / CAM unified sign-in and account binding."""

from octop.infra.auth.tencent_cloud.config import TENCENT_CLOUD_KIND, TencentCloudAuthConfig
from octop.infra.auth.tencent_cloud.service import TencentCloudAuthService

__all__ = ["TENCENT_CLOUD_KIND", "TencentCloudAuthConfig", "TencentCloudAuthService"]

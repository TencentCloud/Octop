"""Database services — RepoBundle and SharedServices DI container."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from octop.config import OctopConfig
from octop.infra.crypto.sealed_repos import (
    SealedBackendRepo,
    SealedProviderRepo,
    SealedVoiceProviderRepo,
)
from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.audit import AuditRepo
from octop.infra.db.repos.auth_challenges import AuthChallengeRepo
from octop.infra.db.repos.backends import BackendRepo
from octop.infra.db.repos.bridge_connections import BridgeConnectionRepo
from octop.infra.db.repos.care_push import CarePushRepo
from octop.infra.db.repos.channels import ChannelRepo
from octop.infra.db.repos.connectors import ConnectorRepo
from octop.infra.db.repos.control_files import ControlFileRepo
from octop.infra.db.repos.cron import CronJobRepo
from octop.infra.db.repos.cron_runs import CronRunRepo
from octop.infra.db.repos.hitl_pending import HitlPendingRepo
from octop.infra.db.repos.invites import InviteRepo
from octop.infra.db.repos.knowledge import KnowledgeRepo
from octop.infra.db.repos.proactive_care_config import ProactiveCareConfigRepo
from octop.infra.db.repos.profile_avatars import ProfileAvatarRepo
from octop.infra.db.repos.providers import ProviderRepo
from octop.infra.db.repos.published_experts import PublishedExpertRepo
from octop.infra.db.repos.resource_group_grants import ResourceGroupGrantRepo
from octop.infra.db.repos.sandbox_bindings import SandboxBindingRepo
from octop.infra.db.repos.search_outbox import SearchOutboxRepo
from octop.infra.db.repos.secrets import SecretRepo
from octop.infra.db.repos.sessions import SessionRepo
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.db.repos.skill_packages import SkillPackageRepo
from octop.infra.db.repos.sso import SsoRepo
from octop.infra.db.repos.thread_messages import ThreadMessageRepo
from octop.infra.db.repos.thread_shares import ThreadShareRepo
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.db.repos.trajectory_events import TrajectoryEventRepo
from octop.infra.db.repos.ui_artifacts import ArtifactRepo
from octop.infra.db.repos.usage import UsageRepo
from octop.infra.db.repos.user_group_members import UserGroupMemberRepo
from octop.infra.db.repos.user_groups import UserGroupRepo
from octop.infra.db.repos.user_policies import UserPolicyRepo
from octop.infra.db.repos.user_recovery_codes import UserRecoveryCodeRepo
from octop.infra.db.repos.user_totp import UserTotpRepo
from octop.infra.db.repos.user_webauthn import UserWebauthnRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.db.repos.voice_providers import VoiceProviderRepo
from octop.infra.db.repos.workspaces import WorkspaceRepo
from octop.infra.utils.paths import PathLayout


@dataclass(frozen=True)
class RepoBundle:
    db: DatabasePool

    user_repo: UserRepo
    user_policy_repo: UserPolicyRepo
    invite_repo: InviteRepo
    agent_repo: AgentRepo
    provider_repo: SealedProviderRepo
    channel_repo: ChannelRepo
    cron_repo: CronJobRepo
    cron_run_repo: CronRunRepo
    hitl_pending_repo: HitlPendingRepo
    session_repo: SessionRepo
    thread_repo: ThreadRepo
    thread_message_repo: ThreadMessageRepo
    search_outbox_repo: SearchOutboxRepo
    thread_share_repo: ThreadShareRepo
    trajectory_event_repo: TrajectoryEventRepo
    secret_repo: SecretRepo
    audit_repo: AuditRepo
    usage_repo: UsageRepo
    settings_repo: SettingsRepo
    storage_backend_repo: SealedBackendRepo
    bridge_connection_repo: BridgeConnectionRepo
    connector_repo: ConnectorRepo
    skill_package_repo: SkillPackageRepo
    published_expert_repo: PublishedExpertRepo
    knowledge_repo: KnowledgeRepo
    voice_provider_repo: SealedVoiceProviderRepo
    care_push_repo: CarePushRepo
    proactive_care_config_repo: ProactiveCareConfigRepo
    sso_repo: SsoRepo
    user_group_repo: UserGroupRepo
    user_group_member_repo: UserGroupMemberRepo
    resource_group_grant_repo: ResourceGroupGrantRepo
    user_totp_repo: UserTotpRepo
    user_webauthn_repo: UserWebauthnRepo
    user_recovery_code_repo: UserRecoveryCodeRepo
    auth_challenge_repo: AuthChallengeRepo
    profile_avatar_repo: ProfileAvatarRepo
    control_file_repo: ControlFileRepo
    sandbox_binding_repo: SandboxBindingRepo
    workspace_repo: WorkspaceRepo | None = None
    artifact_repo: ArtifactRepo | None = None

    @classmethod
    def from_pool(cls, db: DatabasePool) -> RepoBundle:
        secret_repo = SecretRepo(db)
        search_outbox_repo = SearchOutboxRepo(db)
        return cls(
            db=db,
            user_repo=UserRepo(db, search_outbox_repo),
            user_policy_repo=UserPolicyRepo(db),
            invite_repo=InviteRepo(db),
            agent_repo=AgentRepo(db, search_outbox_repo),
            provider_repo=SealedProviderRepo(ProviderRepo(db), secret_repo),
            channel_repo=ChannelRepo(db),
            cron_repo=CronJobRepo(db),
            cron_run_repo=CronRunRepo(db),
            hitl_pending_repo=HitlPendingRepo(db),
            session_repo=SessionRepo(db),
            thread_repo=ThreadRepo(db, search_outbox_repo),
            thread_message_repo=ThreadMessageRepo(db, search_outbox_repo),
            search_outbox_repo=search_outbox_repo,
            thread_share_repo=ThreadShareRepo(db),
            trajectory_event_repo=TrajectoryEventRepo(db),
            secret_repo=secret_repo,
            audit_repo=AuditRepo(db),
            usage_repo=UsageRepo(db),
            settings_repo=SettingsRepo(db),
            storage_backend_repo=SealedBackendRepo(BackendRepo(db), secret_repo),
            bridge_connection_repo=BridgeConnectionRepo(db),
            connector_repo=ConnectorRepo(db),
            skill_package_repo=SkillPackageRepo(db),
            published_expert_repo=PublishedExpertRepo(db),
            knowledge_repo=KnowledgeRepo(db),
            voice_provider_repo=SealedVoiceProviderRepo(VoiceProviderRepo(db), secret_repo),
            care_push_repo=CarePushRepo(db),
            proactive_care_config_repo=ProactiveCareConfigRepo(db),
            sso_repo=SsoRepo(db),
            user_group_repo=UserGroupRepo(db),
            user_group_member_repo=UserGroupMemberRepo(db),
            resource_group_grant_repo=ResourceGroupGrantRepo(db),
            user_totp_repo=UserTotpRepo(db),
            user_webauthn_repo=UserWebauthnRepo(db),
            user_recovery_code_repo=UserRecoveryCodeRepo(db),
            auth_challenge_repo=AuthChallengeRepo(db),
            profile_avatar_repo=ProfileAvatarRepo(db),
            control_file_repo=ControlFileRepo(db),
            workspace_repo=WorkspaceRepo(db),
            sandbox_binding_repo=SandboxBindingRepo(db),
            artifact_repo=ArtifactRepo(db),
        )


@dataclass(frozen=True)
class SharedServices:
    paths: PathLayout
    config: OctopConfig
    repos: RepoBundle

    @property
    def db(self) -> DatabasePool:
        return self.repos.db

    @property
    def user_repo(self) -> UserRepo:
        return self.repos.user_repo

    @property
    def user_policy_repo(self) -> UserPolicyRepo:
        return self.repos.user_policy_repo

    @property
    def invite_repo(self) -> InviteRepo:
        return self.repos.invite_repo

    @property
    def agent_repo(self) -> AgentRepo:
        return self.repos.agent_repo

    @property
    def provider_repo(self) -> SealedProviderRepo:
        return self.repos.provider_repo

    @property
    def channel_repo(self) -> ChannelRepo:
        return self.repos.channel_repo

    @property
    def cron_repo(self) -> CronJobRepo:
        return self.repos.cron_repo

    @property
    def cron_run_repo(self) -> CronRunRepo:
        return self.repos.cron_run_repo

    @property
    def hitl_pending_repo(self) -> HitlPendingRepo:
        return self.repos.hitl_pending_repo

    @property
    def session_repo(self) -> SessionRepo:
        return self.repos.session_repo

    @property
    def thread_repo(self) -> ThreadRepo:
        return self.repos.thread_repo

    @property
    def thread_message_repo(self) -> ThreadMessageRepo:
        return self.repos.thread_message_repo

    @property
    def search_outbox_repo(self) -> SearchOutboxRepo:
        return self.repos.search_outbox_repo

    @property
    def thread_share_repo(self) -> ThreadShareRepo:
        return self.repos.thread_share_repo

    @property
    def trajectory_event_repo(self) -> TrajectoryEventRepo:
        return self.repos.trajectory_event_repo

    @property
    def secret_repo(self) -> SecretRepo:
        return self.repos.secret_repo

    @property
    def audit_repo(self) -> AuditRepo:
        return self.repos.audit_repo

    @property
    def usage_repo(self) -> UsageRepo:
        return self.repos.usage_repo

    @property
    def settings_repo(self) -> SettingsRepo:
        return self.repos.settings_repo

    @property
    def storage_backend_repo(self) -> SealedBackendRepo:
        return self.repos.storage_backend_repo

    @property
    def bridge_connection_repo(self) -> BridgeConnectionRepo:
        return self.repos.bridge_connection_repo

    @property
    def connector_repo(self) -> ConnectorRepo:
        return self.repos.connector_repo

    @property
    def skill_package_repo(self) -> SkillPackageRepo:
        return self.repos.skill_package_repo

    @property
    def published_expert_repo(self) -> PublishedExpertRepo:
        return self.repos.published_expert_repo

    @property
    def knowledge_repo(self) -> KnowledgeRepo:
        return self.repos.knowledge_repo

    @property
    def voice_provider_repo(self) -> SealedVoiceProviderRepo:
        return self.repos.voice_provider_repo

    @property
    def care_push_repo(self) -> CarePushRepo:
        return self.repos.care_push_repo

    @property
    def proactive_care_config_repo(self) -> ProactiveCareConfigRepo:
        return self.repos.proactive_care_config_repo

    @property
    def sso_repo(self) -> SsoRepo:
        return self.repos.sso_repo

    @property
    def user_totp_repo(self) -> UserTotpRepo:
        return self.repos.user_totp_repo

    @property
    def user_webauthn_repo(self) -> UserWebauthnRepo:
        return self.repos.user_webauthn_repo

    @property
    def user_recovery_code_repo(self) -> UserRecoveryCodeRepo:
        return self.repos.user_recovery_code_repo

    @property
    def auth_challenge_repo(self) -> AuthChallengeRepo:
        return self.repos.auth_challenge_repo

    @property
    def profile_avatar_repo(self) -> ProfileAvatarRepo:
        return self.repos.profile_avatar_repo

    @property
    def control_file_repo(self) -> ControlFileRepo:
        return self.repos.control_file_repo

    @property
    def artifact_repo(self) -> ArtifactRepo:
        return self.repos.artifact_repo or ArtifactRepo(self.repos.db)

    @property
    def workspace_repo(self) -> WorkspaceRepo:
        repo = self.repos.workspace_repo
        if repo is None:
            return WorkspaceRepo(self.repos.db)
        return repo

    @property
    def sandbox_binding_repo(self) -> SandboxBindingRepo:
        return self.repos.sandbox_binding_repo

    def avatars(self, kind: str) -> Any:
        from octop.infra.users.profile_avatar import AvatarNamespace

        return AvatarNamespace(self.profile_avatar_repo, kind)


def build_shared_services(
    *, db: DatabasePool, paths: PathLayout, config: OctopConfig
) -> SharedServices:
    return SharedServices(
        paths=paths,
        config=config,
        repos=RepoBundle.from_pool(db),
    )

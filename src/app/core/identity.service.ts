import { Injectable, computed, signal } from '@angular/core';
import { ProfileType, WORKSTATIONS, WorkstationUser, normalizeWorkstationUser } from '@lemon/boards-sdk';

export interface ChatIdentity {
  profileId: string;
  profileName: string;
  profileType: ProfileType;
  workstationUser: WorkstationUser;
}

const STORAGE_KEY = 'lemon_boards_identity';

const DEFAULT_IDENTITY: ChatIdentity = {
  profileId: '1f3e6a64-721c-4d1d-8d52-6c3f4e30d30b',
  profileName: 'Мой Дом (Игрок)',
  profileType: 'HUMAN',
  workstationUser: 'ПК-1',
};

@Injectable({ providedIn: 'root' })
export class IdentityService {
  private readonly state = signal<ChatIdentity>(this.restore());

  readonly identity = this.state.asReadonly();
  readonly workstation = computed(() => this.state().workstationUser);
  readonly profileName = computed(() => this.state().profileName);
  readonly workstationOptions = WORKSTATIONS;

  setWorkstation(user: WorkstationUser): void {
    if (!WORKSTATIONS.includes(user)) return;
    this.patch({ workstationUser: user });
  }

  headers(): Record<string, string> {
    const identity = this.state();
    return {
      'x-profile-id': identity.profileId,
      'x-profile-name': encodeURIComponent(identity.profileName),
      'x-profile-type': identity.profileType,
      'x-workstation-user': identity.workstationUser.replace('ПК-', 'PC-'),
    };
  }

  private patch(patch: Partial<ChatIdentity>): void {
    const next = { ...this.state(), ...patch };
    this.state.set(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }

  private restore(): ChatIdentity {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return DEFAULT_IDENTITY;
      const parsed = JSON.parse(raw) as Partial<ChatIdentity>;
      return {
        profileId: parsed.profileId?.trim() || DEFAULT_IDENTITY.profileId,
        profileName: parsed.profileName?.trim() || DEFAULT_IDENTITY.profileName,
        profileType:
          parsed.profileType === 'AGENT' || parsed.profileType === 'GM'
            ? parsed.profileType
            : 'HUMAN',
        workstationUser:
          normalizeWorkstationUser(parsed.workstationUser) ?? DEFAULT_IDENTITY.workstationUser,
      };
    } catch {
      return DEFAULT_IDENTITY;
    }
  }
}

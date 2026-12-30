import { validate } from 'class-validator';
import type { UserRepo } from '@akasha/db/repos/user/user.repo';
import type { Workspace } from '@akasha/db/types/entity.types';
import type { IAuditService } from '../../integrations/audit/audit.service';
import { UpdateUserDto } from './dto/update-user.dto';
import { UserService } from './user.service';

describe.each(['openPageTocByDefault', 'openPageCommentsByDefault'])(
  '%s preference',
  (key) => {
    it.each([true, false])(
      'saves %s as an account preference',
      async (value) => {
        const updateUserDto = Object.assign(new UpdateUserDto(), {
          [key]: value,
        });
        expect(await validate(updateUserDto)).toEqual([]);

        const user = { id: 'user-1' };
        const updated = {
          ...user,
          settings: { preferences: { [key]: value } },
        };
        const repo = {
          findById: jest.fn().mockResolvedValue(user),
          updatePreference: jest.fn().mockResolvedValue(updated),
        };
        const service = new UserService(
          repo as unknown as UserRepo,
          {} as IAuditService,
        );
        const workspace = { id: 'workspace-1' } as Workspace;

        await expect(
          service.update(updateUserDto, user.id, workspace),
        ).resolves.toEqual(updated);
        expect(repo.updatePreference).toHaveBeenCalledWith(user.id, key, value);
      },
    );

    it.each([null, 'true', 1])(
      'rejects non-boolean value %p',
      async (value) => {
        const updateUserDto = Object.assign(new UpdateUserDto(), {
          [key]: value,
        });
        expect(await validate(updateUserDto)).toEqual([
          expect.objectContaining({ property: key }),
        ]);
      },
    );
  },
);

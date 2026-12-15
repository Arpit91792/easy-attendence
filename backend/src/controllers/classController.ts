import { Request, Response } from 'express';
import { Types } from 'mongoose';
import type { Server as SocketIOServer } from 'socket.io';
import { z } from 'zod';
import { AuthenticatedRequest } from '../middleware/auth';
import { AcademicClass } from '../models/AcademicClass';
import { objectIdParamSchema, parseRouteParam } from '../middleware/routeParams';
import {
  addStudentToClass,
  createClass,
  deactivateClass,
  findExistingStudentEnrollmentNumbers,
  getClassForUser,
  listClassesForUser,
  removeStudentFromClass,
  updateClass,
  updateClassGeofencing,
} from '../services/classService';
import {
  isValidGeofencePolygon,
  MAX_GEOFENCE_RADIUS_METERS,
  MIN_GEOFENCE_RADIUS_METERS,
} from '../services/geofencingService';

const geofencingSchema = z.object({
  enabled: z.boolean(),
  shape: z.enum(['CIRCLE', 'POLYGON']).optional(),
  latitude: z.number().finite().min(-90).max(90).optional(),
  longitude: z.number().finite().min(-180).max(180).optional(),
  points: z.array(z.object({
    latitude: z.number().finite().min(-90).max(90),
    longitude: z.number().finite().min(-180).max(180),
  }).strict()).length(4).optional(),
  radius: z.number()
    .finite()
    .min(MIN_GEOFENCE_RADIUS_METERS)
    .max(MAX_GEOFENCE_RADIUS_METERS)
    .default(MAX_GEOFENCE_RADIUS_METERS),
}).superRefine((value, context) => {
  const shape = value.shape ?? (value.points ? 'POLYGON' : 'CIRCLE');
  if (value.enabled && shape === 'CIRCLE' &&
    (value.latitude === undefined || value.longitude === undefined)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['latitude'],
      message: 'A center location is mandatory for circular geofencing.',
    });
  }
  if (value.enabled && shape === 'POLYGON' &&
    (!value.points || !isValidGeofencePolygon(value.points))) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['points'],
      message: 'Polygon geofencing needs four valid, distinct points forming a non-crossing boundary.',
    });
  }
});

const studentSchema = z.object({
  enrollmentNo: z.string().trim().toUpperCase().min(1).max(120),
  name: z.string().trim().toUpperCase().min(2).max(120),
  email: z.string().trim().email().max(254).optional(),
  mobileNumber: z.string().trim().max(30).optional(),
});

const createClassSchema = z.object({
  collegeName: z.string().trim().min(2).max(160),
  branch: z.string().trim().toUpperCase().min(1).max(120),
  semester: z.string().trim().toUpperCase().min(1).max(40),
  section: z.string().trim().min(1).max(40),
  academicYear: z.string().trim().min(4).max(20),
  subjectIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).max(100).default([]),
  students: z.array(studentSchema).max(1000).default([]),
  geofencing: geofencingSchema.optional(),
}).superRefine((input, context) => {
  const enrollments = input.students.map((student) => student.enrollmentNo.toLowerCase());
  if (new Set(enrollments).size !== enrollments.length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['students'],
      message: 'Enrollment numbers must be unique.',
    });
  }
});

const eventParticipantSchema = z.object({
  identifier: z.string().trim().min(1).max(120),
  name: z.string().trim().toUpperCase().min(2).max(120),
});

const createEventSchema = z.object({
  kind: z.literal('EVENT'),
  collegeName: z.string().trim().min(2).max(160),
  eventName: z.string().trim().min(2).max(160),
  eventDescription: z.string().trim().max(1000).optional(),
  eventDate: z.string().trim().max(40).optional(),
  venue: z.string().trim().max(160).optional(),
  identifierType: z.enum([
    'Email Address',
    'Mobile Number',
    'Registration ID',
    'Employee ID',
    'Roll Number',
    'Custom Identifier',
  ]),
  customIdentifierLabel: z.string().trim().min(1).max(80).optional(),
  participants: z.array(eventParticipantSchema).max(1000).default([]),
  geofencing: geofencingSchema.optional(),
}).superRefine((input, context) => {
  if (input.identifierType === 'Custom Identifier' && !input.customIdentifierLabel?.trim()) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['customIdentifierLabel'],
      message: 'Enter a label for the custom identifier.',
    });
  }
  const keys = input.participants.map(({ identifier }) => identifier.toLowerCase());
  if (new Set(keys).size !== keys.length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['participants'],
      message: 'Participant identifiers must be unique within the event.',
    });
  }
  if (input.identifierType === 'Email Address') {
    input.participants.forEach(({ identifier }, index) => {
      if (!z.string().email().safeParse(identifier).success) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['participants', index, 'identifier'],
          message: 'Enter a valid email address for this identifier.',
        });
      }
    });
  }
});

const checkEnrollmentNumbersSchema = z.object({
  enrollmentNumbers: z.array(z.string().trim().toUpperCase().min(1).max(120)).min(1).max(1000),
});

const updateClassSchema = z.object({
  collegeName: z.string().trim().min(2).max(160).optional(),
  branch: z.string().trim().toUpperCase().min(1).max(120).optional(),
  semester: z.string().trim().toUpperCase().min(1).max(40).optional(),
  section: z.string().trim().min(1).max(40).optional(),
  academicYear: z.string().trim().min(4).max(20).optional(),
  subjectIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).max(100).optional(),
  geofencing: geofencingSchema.optional(),
}).refine((input) => Object.keys(input).length > 0, {
  message: 'Provide at least one field to update.',
});

export async function listClassesHandler(req: AuthenticatedRequest, res: Response) {
  if (!req.auth) {
    res.status(401).json({ success: false, message: 'Authentication required.' });
    return;
  }
  const canViewAllClasses = req.auth.role === 'SUPER_ADMIN' || req.auth.role === 'TEACHER';
  res.json({
    success: true,
    classes: await listClassesForUser(req.auth.userId, canViewAllClasses),
  });
}

export async function getClassHandler(req: AuthenticatedRequest, res: Response) {
  if (!req.auth) {
    res.status(401).json({ success: false, message: 'Authentication required.' });
    return;
  }
  const classId = parseRouteParam(
    req,
    res,
    'classId',
    objectIdParamSchema,
    'Invalid class ID.'
  );
  if (!classId) return;
  const classRecord = await getClassForUser(
    classId,
    req.auth.userId,
    req.auth.role === 'SUPER_ADMIN' || req.auth.role === 'TEACHER'
  );
  if (!classRecord) {
    res.status(404).json({ success: false, message: 'Class not found.' });
    return;
  }
  res.json({ success: true, class: classRecord });
}

export async function checkEnrollmentNumbersHandler(req: Request, res: Response) {
  const input = checkEnrollmentNumbersSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({
      success: false,
      message: 'Provide between 1 and 1000 valid enrollment numbers.',
      errors: input.error.flatten().fieldErrors,
    });
    return;
  }
  const enrollmentNumbers = await findExistingStudentEnrollmentNumbers(input.data.enrollmentNumbers);
  res.json({ success: true, enrollmentNumbers });
}

export async function createClassHandler(req: AuthenticatedRequest, res: Response) {
  if (typeof req.body === 'object' && req.body !== null && req.body.kind === 'EVENT') {
    const eventInput = createEventSchema.safeParse(req.body);
    if (!eventInput.success) {
      res.status(400).json({
        success: false,
        message: 'Provide valid event details and unique participant identifiers.',
        errors: eventInput.error.flatten().fieldErrors,
      });
      return;
    }
    if (!req.auth || !Types.ObjectId.isValid(req.auth.userId)) {
      res.status(401).json({ success: false, message: 'A database-backed administrator session is required.' });
      return;
    }
    const currentYear = new Date().getFullYear();
    const identifierLabel = eventInput.data.identifierType === 'Custom Identifier'
      ? eventInput.data.customIdentifierLabel!.trim()
      : eventInput.data.identifierType;
    try {
      const classId = await createClass(
        {
          kind: 'EVENT',
          collegeName: eventInput.data.collegeName,
          branch: 'EVENT',
          semester: 'EVENT',
          section: 'EVENT',
          academicYear: `${currentYear}-${currentYear + 1}`,
          teacherIds: [],
          subjectIds: [],
          eventName: eventInput.data.eventName,
          eventDescription: eventInput.data.eventDescription,
          eventDate: eventInput.data.eventDate,
          venue: eventInput.data.venue,
          participantIdentifierLabel: identifierLabel,
          students: eventInput.data.participants.map(({ identifier, name }) => ({
            rollNumber: identifier,
            enrollmentNo: identifier,
            participantIdentifier: identifier,
            name,
          })),
          geofencing: eventInput.data.geofencing,
        },
        req.auth.userId
      );
      res.status(201).json({ success: true, classId });
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
        res.status(409).json({
          success: false,
          message: 'A participant identifier is already registered for this event.',
        });
        return;
      }
      if (error instanceof Error && error.message.includes('selected')) {
        res.status(400).json({ success: false, message: error.message });
        return;
      }
      throw error;
    }
    return;
  }

  const input = createClassSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({
      success: false,
      message: 'Provide valid class details and unique students.',
      errors: input.error.flatten().fieldErrors,
    });
    return;
  }
  if (!req.auth || !Types.ObjectId.isValid(req.auth.userId)) {
    res.status(401).json({ success: false, message: 'A database-backed administrator session is required.' });
    return;
  }
  try {
    const classId = await createClass(
      {
        ...input.data,
        teacherIds: [],
        students: input.data.students.map((student) => ({
          ...student,
          rollNumber: student.enrollmentNo,
        })),
      },
      req.auth.userId
    );
    res.status(201).json({ success: true, classId });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      res.status(409).json({
        success: false,
        message: 'An active class or student with this enrollment number already exists.',
      });
      return;
    }
    if (error instanceof Error && error.message.includes('selected')) {
      res.status(400).json({ success: false, message: error.message });
      return;
    }
    throw error;
  }
}

export async function addStudentHandler(req: Request, res: Response) {
  const classId = parseRouteParam(
    req,
    res,
    'classId',
    objectIdParamSchema,
    'Invalid class ID.'
  );
  if (!classId) return;
  const input = z.object({
    enrollmentNo: z.string().trim().toUpperCase().min(1).max(120).optional(),
    participantIdentifier: z.string().trim().min(1).max(120).optional(),
    name: z.string().trim().toUpperCase().min(2).max(120),
    email: z.string().trim().email().max(254).optional(),
    mobileNumber: z.string().trim().max(30).optional(),
  }).refine((value) => Boolean(value.enrollmentNo || value.participantIdentifier), {
    message: 'Provide an enrollment number or participant identifier.',
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: 'Provide valid student details.' });
    return;
  }
  if (input.data.participantIdentifier) {
    const classRecord = await AcademicClass.findById(classId)
      .select('kind participantIdentifierLabel')
      .lean();
    if (
      classRecord?.kind === 'EVENT' &&
      classRecord.participantIdentifierLabel === 'Email Address' &&
      !z.string().email().safeParse(input.data.participantIdentifier).success
    ) {
      res.status(400).json({ success: false, message: 'Enter a valid email address for this participant.' });
      return;
    }
  }
  try {
    const studentId = await addStudentToClass(classId, {
      ...input.data,
      rollNumber: input.data.enrollmentNo || input.data.participantIdentifier || '',
    });
    if (!studentId) {
      res.status(404).json({ success: false, message: 'Class not found.' });
      return;
    }
    res.status(201).json({ success: true, studentId });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
      res.status(409).json({
        success: false,
        message: input.data.participantIdentifier
          ? 'This participant identifier is already registered for the event.'
          : 'This enrollment number is already registered.',
      });
      return;
    }
    if (error instanceof Error && error.message.includes('required')) {
      res.status(400).json({ success: false, message: error.message });
      return;
    }
    throw error;
  }
}

export async function updateClassHandler(req: AuthenticatedRequest, res: Response) {
  if (!req.auth) {
    res.status(401).json({ success: false, message: 'Authentication required.' });
    return;
  }
  const classId = parseRouteParam(req, res, 'classId', objectIdParamSchema, 'Invalid class ID.');
  if (!classId) return;
  const input = updateClassSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({
      success: false,
      message: 'Provide valid class update fields.',
      errors: input.error.flatten().fieldErrors,
    });
    return;
  }
  try {
    const updated = await updateClass(
      classId,
      req.auth.userId,
      req.auth.role as 'SUPER_ADMIN' | 'TEACHER',
      input.data
    );
    if (!updated) {
      res.status(404).json({ success: false, message: 'Class not found or not assigned to this teacher.' });
      return;
    }
    if (
      input.data.branch !== undefined ||
      input.data.semester !== undefined ||
      input.data.section !== undefined
    ) {
      const io = req.app.get('io') as SocketIOServer | undefined;
      io?.emit('student:profile:updated');
    }
    res.json({ success: true, class: updated });
  } catch (error) {
    res.status(error instanceof Error && error.message.includes('active session') ? 409 : 400).json({
      success: false,
      message: error instanceof Error ? error.message : 'Unable to update class.',
    });
  }
}

export async function updateClassGeofencingHandler(req: AuthenticatedRequest, res: Response) {
  if (!req.auth) {
    res.status(401).json({ success: false, message: 'Authentication required.' });
    return;
  }
  const classId = parseRouteParam(req, res, 'classId', objectIdParamSchema, 'Invalid class ID.');
  if (!classId) return;
  const input = geofencingSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({
      success: false,
      message: 'Provide valid geofencing settings.',
      errors: input.error.flatten().fieldErrors,
    });
    return;
  }
  try {
    const updated = await updateClassGeofencing(
      classId,
      req.auth.userId,
      req.auth.role as 'SUPER_ADMIN' | 'TEACHER',
      input.data
    );
    if (!updated) {
      res.status(404).json({ success: false, message: 'Class not found or not assigned to this teacher.' });
      return;
    }
    res.json({ success: true, class: updated });
  } catch (error) {
    res.status(409).json({
      success: false,
      message: error instanceof Error ? error.message : 'Unable to update geofencing.',
    });
  }
}

export async function removeStudentHandler(req: Request, res: Response) {
  const classId = parseRouteParam(
    req,
    res,
    'classId',
    objectIdParamSchema,
    'Invalid class ID.'
  );
  if (!classId) return;
  const studentId = parseRouteParam(
    req,
    res,
    'studentId',
    objectIdParamSchema,
    'Invalid student ID.'
  );
  if (!studentId) return;
  const removed = await removeStudentFromClass(classId, studentId);
  if (!removed) {
    res.status(404).json({ success: false, message: 'Student enrollment not found.' });
    return;
  }
  res.json({ success: true });
}

export async function deleteClassHandler(req: Request, res: Response) {
  const classId = parseRouteParam(
    req,
    res,
    'classId',
    objectIdParamSchema,
    'Invalid class ID.'
  );
  if (!classId) return;
  const deleted = await deactivateClass(classId);
  if (!deleted) {
    res.status(404).json({ success: false, message: 'Class not found.' });
    return;
  }
  res.json({ success: true });
}
